import { type Database, schema, type Transaction } from "@truman3/db";
import { and, desc, eq } from "drizzle-orm";
import type { PersonContext } from "../participants/session.ts";

/**
 * A participant's visits. A visit is a stretch of use with no gap longer than the study's
 * `visitGapMinutes`. Coming back after a longer one starts the next. A live stream site decides
 * which streams are on by visit, and counts each stream's time from the visit's start. ADR 112.
 */

const MINUTE_MS = 60 * 1000;
/** How long away is a new visit, unless a study says. */
export const DEFAULT_GAP_MINUTES = 30;
/** Being seen again within this long isn't worth another write. */
const SEEN_EVERY_MS = 5 * 1000;

export interface Visit {
  number: number;
  startedAt: Date;
}

type VisitContext = Pick<PersonContext, "worldId" | "actorId" | "settings">;

/**
 * The participant's visit now: the open one, or a new one if they've been away longer than the
 * gap. Asking is what counts as being here, so it moves the visit's last-seen time.
 */
export async function currentVisit(
  db: Database | Transaction,
  context: VisitContext,
  now: Date,
): Promise<Visit> {
  const theirs = and(
    eq(schema.visits.worldId, context.worldId),
    eq(schema.visits.actorId, context.actorId),
  );
  const latest = async (tx: Database | Transaction) =>
    (await tx.select().from(schema.visits).where(theirs).orderBy(desc(schema.visits.number)))[0];

  return db.transaction(async (tx) => {
    const last = await latest(tx);
    const gapMs = (context.settings.visitGapMinutes ?? DEFAULT_GAP_MINUTES) * MINUTE_MS;
    if (last && now.getTime() - last.lastSeenAt.getTime() <= gapMs) {
      if (now.getTime() - last.lastSeenAt.getTime() >= SEEN_EVERY_MS) {
        await tx
          .update(schema.visits)
          .set({ lastSeenAt: now })
          .where(and(theirs, eq(schema.visits.number, last.number)));
      }
      return { number: last.number, startedAt: last.startedAt };
    }
    const number = (last?.number ?? 0) + 1;
    const made = await tx
      .insert(schema.visits)
      .values({
        worldId: context.worldId,
        actorId: context.actorId,
        number,
        startedAt: now,
        lastSeenAt: now,
      })
      // Two asks at the same moment both get here. The first one's visit is the visit.
      .onConflictDoNothing()
      .returning();
    const visit = made[0] ?? (await latest(tx));
    if (!visit) {
      throw new Error("The visit wasn't made.");
    }
    return { number: visit.number, startedAt: visit.startedAt };
  });
}
