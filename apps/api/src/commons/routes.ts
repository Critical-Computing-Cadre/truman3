import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  About,
  COMMONS_CONTRACT,
  JoinLink,
  NewJoinLink,
  NewSeat,
  NewWorld,
  Refusal,
  Seat,
  World,
} from "@truman3/core";
import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { studyAddress } from "../admin/addresses.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { realClock } from "../participants/session.ts";
import { createRateLimiter } from "../rate-limit.ts";
import { type Grant, grantFromRequest, refuse } from "./grant.ts";
import { makeJoinLink } from "./join-links.ts";
import { changeSeat, describeSeat, findSeat, makeSeat } from "./seats.ts";
import { changeWorld, describeWorld, findMadeWorld, makeWorld } from "./worlds.ts";

/**
 * What Truman offers something outside it that holds a commons grant, under /commons/v0. The
 * routes and their shapes follow the Long Commons platform contract. ADR 110.
 */

/** How many calls one grant may make in a minute. */
const CALLS_PER_MINUTE = 600;

export type CommonsEnv = { Variables: { grant: Grant } };

type SeatContext = Context<
  CommonsEnv,
  "/commons/v0/seats/:seatId" | "/commons/v0/seats/:seatId/pause"
>;

const refusal = (description: string) => ({
  description,
  content: { "application/json": { schema: Refusal } },
});
/** What any route here can answer instead. */
export const refusals = {
  401: refusal("No grant, or one that's been revoked or has expired"),
  403: refusal("Not in this grant's study"),
  404: refusal("Not found"),
  409: refusal("Not possible in the state it's in"),
  422: refusal("The request doesn't fit"),
  429: refusal("Too many calls"),
};

const aboutRoute = createRoute({
  method: "get",
  path: "/commons/v0/about",
  summary: "Which contract this Truman follows, and which of its doors are open",
  security: [{ grant: [] }],
  responses: {
    200: { description: "About", content: { "application/json": { schema: About } } },
    ...refusals,
  },
});

const worldReply = {
  200: { description: "The world", content: { "application/json": { schema: World } } },
  ...refusals,
};
const worldParams = z.object({ worldId: z.string() });

const makeWorldRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds",
  summary: "Make a shared world from a saved version of the grant's study",
  security: [{ grant: [] }],
  request: { body: { required: true, content: { "application/json": { schema: NewWorld } } } },
  responses: worldReply,
});

const readWorldRoute = createRoute({
  method: "get",
  path: "/commons/v0/worlds/{worldId}",
  summary: "How a made world is now",
  security: [{ grant: [] }],
  request: { params: worldParams },
  responses: worldReply,
});

const changeWorldRoute = (action: "pause" | "resume" | "close", summary: string) =>
  createRoute({
    method: "post",
    path: `/commons/v0/worlds/{worldId}/${action}`,
    summary,
    security: [{ grant: [] }],
    request: { params: worldParams },
    responses: worldReply,
  });

const makeJoinLinkRoute = createRoute({
  method: "post",
  path: "/commons/v0/join-links",
  summary: "Make one address that fills a group of worlds",
  security: [{ grant: [] }],
  request: { body: { required: true, content: { "application/json": { schema: NewJoinLink } } } },
  responses: {
    200: { description: "The link", content: { "application/json": { schema: JoinLink } } },
    ...refusals,
  },
});

const seatReply = {
  200: { description: "The seat", content: { "application/json": { schema: Seat } } },
  ...refusals,
};
const seatParams = z.object({ seatId: z.string() });

const makeSeatRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/seats",
  summary: "Put a member account in a world, for something outside Truman to act as",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    body: { required: true, content: { "application/json": { schema: NewSeat } } },
  },
  responses: seatReply,
});

const changeSeatRoute = (action: "pause" | "resume", summary: string) =>
  createRoute({
    method: "post",
    path: `/commons/v0/seats/{seatId}/${action}`,
    summary,
    security: [{ grant: [] }],
    request: { params: seatParams },
    responses: seatReply,
  });

const removeSeatRoute = createRoute({
  method: "delete",
  path: "/commons/v0/seats/{seatId}",
  summary: "Remove a seat for good. What it wrote stays",
  security: [{ grant: [] }],
  request: { params: seatParams },
  responses: seatReply,
});

const WRONG_SEAT = "That isn't a seat of this grant's study.";
const REMOVED_SEAT = "That seat has been removed.";

const WRONG_STUDY = "That isn't a world of this grant's study.";

export function createCommonsRoutes({
  db,
  clock = realClock,
  hosted = false,
  participantAppUrl = "http://localhost:5180",
  participantDomains,
  participantDomainDefault,
}: ParticipantRouteDependencies) {
  const app = new OpenAPIHono<CommonsEnv>({
    // A body or address that doesn't fit is refused in the contract's words.
    defaultHook: (result, c) =>
      result.success
        ? undefined
        : refuse(
            c,
            422,
            "invalid",
            result.error.issues
              .map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "))
              .join("; "),
          ),
  });
  const allow = createRateLimiter({ max: CALLS_PER_MINUTE, windowMs: 60_000 });

  // Every route needs a grant, checked before anything else is looked at.
  const needsGrant: MiddlewareHandler<CommonsEnv> = async (c, next) => {
    const grant = await grantFromRequest(c, db, clock(), hosted);
    if (!grant) {
      return refuse(c, 401, "no-grant", "This needs a commons grant that works.");
    }
    if (!allow(grant.id)) {
      return refuse(c, 429, "rule", "Too many calls in a minute. Wait a little and try again.");
    }
    c.set("grant", grant);
    await next();
  };
  app.use("/commons/v0/*", needsGrant);

  app.openapi(aboutRoute, (c) =>
    c.json(
      {
        contract: COMMONS_CONTRACT,
        platform: "truman3",
        doors: {
          worlds: true,
          seats: false,
          record: false,
          clock: false,
          civic: false,
          scheduled: false,
        },
      },
      200,
    ),
  );

  app.openapi(makeWorldRoute, async (c) => {
    const made = await makeWorld(db, c.get("grant"), c.req.valid("json"));
    if ("problem" in made) {
      return refuse(c, 422, "invalid", made.problem);
    }
    return c.json(await describeWorld(db, made.world, clock()), 200);
  });

  app.openapi(readWorldRoute, async (c) => {
    const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 403, "wrong-study", WRONG_STUDY);
    }
    return c.json(await describeWorld(db, world, clock()), 200);
  });

  for (const [action, summary] of [
    ["pause", "Stop everyone in a world from acting, until it's resumed. Its time keeps running"],
    ["resume", "Let a paused world carry on"],
    ["close", "Close a world for good, before its closing time"],
  ] as const) {
    app.openapi(changeWorldRoute(action, summary), async (c) => {
      const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
      if (!world) {
        return refuse(c, 403, "wrong-study", WRONG_STUDY);
      }
      const changed = await changeWorld(db, world, action, clock());
      if (changed === "closed") {
        return refuse(c, 409, "world-closed", "This world has closed, and can't be opened again.");
      }
      return c.json(await describeWorld(db, changed, clock()), 200);
    });
  }

  app.openapi(makeSeatRoute, async (c) => {
    const grant = c.get("grant");
    const world = await findMadeWorld(db, grant, c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 403, "wrong-study", WRONG_STUDY);
    }
    const made = await makeSeat(db, grant, world, c.req.valid("json"), clock());
    if ("problem" in made) {
      return made.closed
        ? refuse(c, 409, "world-closed", made.problem)
        : refuse(c, 422, "invalid", made.problem);
    }
    return c.json(await describeSeat(db, made.seat), 200);
  });

  const seatChange = (action: "pause" | "resume" | "remove") => async (c: SeatContext) => {
    const seat = await findSeat(db, c.get("grant"), c.req.param("seatId"));
    if (!seat) {
      return refuse(c, 403, "wrong-study", WRONG_SEAT);
    }
    if (seat === "removed") {
      return refuse(c, 404, "not-found", REMOVED_SEAT);
    }
    return c.json(await describeSeat(db, await changeSeat(db, seat, action, clock())), 200);
  };
  app.openapi(
    changeSeatRoute("pause", "Stop a seat acting, until it's resumed"),
    seatChange("pause"),
  );
  app.openapi(changeSeatRoute("resume", "Let a paused seat act again"), seatChange("resume"));
  app.openapi(removeSeatRoute, seatChange("remove"));

  app.openapi(makeJoinLinkRoute, async (c) => {
    const grant = c.get("grant");
    const link = await makeJoinLink(db, grant, c.req.valid("json"));
    if (!link) {
      return refuse(c, 403, "wrong-study", "One of those isn't a world of this grant's study.");
    }
    const [study] = await db
      .select({ domain: schema.studies.participantDomain })
      .from(schema.studies)
      .where(eq(schema.studies.id, grant.studyId));
    const base = studyAddress(study?.domain ?? null, {
      participantAppUrl,
      ...(participantDomains ? { participantDomains } : {}),
      participantDomainDefault,
    }).replace(/\/$/, "");
    return c.json({ id: link.id, url: `${base}/join/${grant.studySlug}?w=${link.code}` }, 200);
  });

  return app;
}
