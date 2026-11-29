import { randomBytes } from "node:crypto";
import type { Refusal, RefusalCode } from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import type { Context } from "hono";
import { teamOfStudy } from "../admin/hosting.ts";
import { bearerToken } from "../admin/session.ts";
import { hashSessionToken } from "../participants/session.ts";

/**
 * The commons grant: a credential for one study that lets something outside Truman make worlds
 * for it. A researcher makes one in the admin app. It's a different kind of thing from a personal
 * access token, which can't reach participants (ADR 64), and neither works as the other. ADR 110.
 */

/** What a grant starts with, so one is easy to recognize, and to scan for. */
export const GRANT_PREFIX = "truman_cg_";

export const newGrantToken = () => `${GRANT_PREFIX}${randomBytes(32).toString("base64url")}`;

export interface Grant {
  id: string;
  studyId: string;
  studySlug: string;
}

/** A refusal in the contract's shape. */
export const refuse = (
  c: Context,
  status: 401 | 403 | 404 | 409 | 422 | 429,
  error: RefusalCode,
  message: string,
) => c.json({ error, message } satisfies Refusal, status);

/** The grant a request carries, or null if it has none that works now. Notes that it was used. */
export async function grantFromRequest(
  c: Context,
  db: Database,
  now: Date,
  /** On a hosted Truman, a grant only works while the operator allows them for its lab. */
  hosted = false,
): Promise<Grant | null> {
  const bearer = bearerToken(c);
  if (!bearer?.startsWith(GRANT_PREFIX)) {
    return null;
  }
  const [row] = await db
    .select({
      id: schema.commonsGrants.id,
      studyId: schema.commonsGrants.studyId,
      studySlug: schema.studies.slug,
    })
    .from(schema.commonsGrants)
    .innerJoin(schema.studies, eq(schema.studies.id, schema.commonsGrants.studyId))
    .where(
      and(
        eq(schema.commonsGrants.tokenHash, hashSessionToken(bearer)),
        isNull(schema.commonsGrants.revokedAt),
        or(isNull(schema.commonsGrants.expiresAt), gt(schema.commonsGrants.expiresAt, now)),
      ),
    );
  if (!row) {
    return null;
  }
  if (hosted && (await teamOfStudy(db, row.studyId))?.limits.commons !== true) {
    return null;
  }
  await db
    .update(schema.commonsGrants)
    .set({ lastUsedAt: now })
    .where(eq(schema.commonsGrants.id, row.id));
  return row;
}
