import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { roleOnStudy } from "@truman3/accounts";
import { schema } from "@truman3/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { newGrantToken } from "../commons/grant.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { hashSessionToken, realClock } from "../participants/session.ts";
import { teamOfStudy } from "./hosting.ts";
import { researcherFromRequest } from "./session.ts";

/**
 * Commons grants, for researchers: making one for a study, seeing which exist, and revoking one.
 * A grant lets something outside Truman reach participants, so only a person makes one, in the
 * admin app. Agents' tokens are refused these routes (see tokens.ts). ADR 110.
 */

const MAX_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

const errorSchema = z.object({ error: z.string() });
const errors = {
  401: { description: "Not signed in", content: { "application/json": { schema: errorSchema } } },
  403: { description: "Not allowed", content: { "application/json": { schema: errorSchema } } },
  404: {
    description: "No such study, or not one of theirs",
    content: { "application/json": { schema: errorSchema } },
  },
};

const grantSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  /** Null means it lasts until it's revoked. */
  expiresAt: z.iso.datetime().nullable(),
  lastUsedAt: z.iso.datetime().nullable(),
});

const params = z.object({ slug: z.string() });

const listRoute = createRoute({
  method: "get",
  path: "/admin/studies/{slug}/commons-grants",
  summary: "A study's commons grants that still work",
  request: { params },
  responses: {
    200: {
      description: "Newest first",
      content: { "application/json": { schema: z.object({ grants: z.array(grantSchema) }) } },
    },
    ...errors,
  },
});

const createGrantRoute = createRoute({
  method: "post",
  path: "/admin/studies/{slug}/commons-grants",
  summary: "Make a commons grant for a study. Its value is shown only in this response",
  request: {
    params,
    body: {
      content: {
        "application/json": {
          schema: z.object({
            name: z.string().trim().min(1).max(100),
            /** Leave out and it lasts until it's revoked. */
            days: z.number().int().min(1).max(MAX_DAYS).optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Made",
      content: { "application/json": { schema: grantSchema.extend({ token: z.string() }) } },
    },
    ...errors,
  },
});

const revokeRoute = createRoute({
  method: "delete",
  path: "/admin/studies/{slug}/commons-grants/{grantId}",
  summary: "Revoke a commons grant. It stops working at once",
  request: { params: params.extend({ grantId: z.uuid() }) },
  responses: {
    200: {
      description: "Revoked",
      content: { "application/json": { schema: z.object({ ok: z.literal(true) }) } },
    },
    ...errors,
  },
});

const describe = (row: typeof schema.commonsGrants.$inferSelect) => ({
  id: row.id,
  name: row.name,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt?.toISOString() ?? null,
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
});

export function createCommonsAdminRoutes({
  db,
  hosted = false,
  clock = realClock,
}: ParticipantRouteDependencies) {
  const app = new OpenAPIHono();
  const signIn = { error: "Please sign in." };
  const notAvailable = { error: "There's no study by that name." };
  const viewOnly = { error: "You can look at this study, but not change it." };

  /** The study a researcher is asking about, and their role on it, or what to tell them. */
  async function studyFor(c: Context, slug: string) {
    const researcher = await researcherFromRequest(c, db);
    if (!researcher) {
      return { problem: c.json(signIn, 401) };
    }
    const [study] = await db
      .select({ id: schema.studies.id })
      .from(schema.studies)
      .where(eq(schema.studies.slug, slug));
    const role = study ? await roleOnStudy(db, researcher.id, study.id) : null;
    if (!study || !role) {
      return { problem: c.json(notAvailable, 404) };
    }
    return { studyId: study.id, role, researcher };
  }

  app.openapi(listRoute, async (c) => {
    const found = await studyFor(c, c.req.valid("param").slug);
    if ("problem" in found) {
      return found.problem;
    }
    const now = clock();
    const rows = await db
      .select()
      .from(schema.commonsGrants)
      .where(
        and(
          eq(schema.commonsGrants.studyId, found.studyId),
          isNull(schema.commonsGrants.revokedAt),
        ),
      )
      .orderBy(desc(schema.commonsGrants.createdAt));
    return c.json(
      { grants: rows.filter(({ expiresAt }) => !expiresAt || expiresAt > now).map(describe) },
      200,
    );
  });

  app.openapi(createGrantRoute, async (c) => {
    const found = await studyFor(c, c.req.valid("param").slug);
    if ("problem" in found) {
      return found.problem;
    }
    if (found.role === "viewer") {
      return c.json(viewOnly, 403);
    }
    // On a hosted Truman, the operator decides which labs may put outside accounts before people.
    if (hosted && (await teamOfStudy(db, found.studyId))?.limits.commons !== true) {
      return c.json(
        {
          error:
            "This Truman's operator hasn't turned on commons grants for your lab. Ask them to.",
        },
        403,
      );
    }
    const { name, days } = c.req.valid("json");
    const token = newGrantToken();
    const [row] = await db
      .insert(schema.commonsGrants)
      .values({
        studyId: found.studyId,
        name,
        tokenHash: hashSessionToken(token),
        createdBy: found.researcher.id,
        expiresAt: days ? new Date(clock().getTime() + days * DAY_MS) : null,
      })
      .returning();
    if (!row) {
      throw new Error("The grant wasn't saved.");
    }
    return c.json({ ...describe(row), token }, 200);
  });

  app.openapi(revokeRoute, async (c) => {
    const { slug, grantId } = c.req.valid("param");
    const found = await studyFor(c, slug);
    if ("problem" in found) {
      return found.problem;
    }
    if (found.role === "viewer") {
      return c.json(viewOnly, 403);
    }
    const [revoked] = await db
      .update(schema.commonsGrants)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.commonsGrants.id, grantId),
          eq(schema.commonsGrants.studyId, found.studyId),
          isNull(schema.commonsGrants.revokedAt),
        ),
      )
      .returning({ id: schema.commonsGrants.id });
    return revoked
      ? c.json({ ok: true as const }, 200)
      : c.json({ error: "That isn't one of this study's grants." }, 404);
  });

  return app;
}
