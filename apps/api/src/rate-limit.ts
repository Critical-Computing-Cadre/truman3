import { createHash } from "node:crypto";
import { type Database, schema } from "@truman3/db";
import { lt, sql } from "drizzle-orm";

/** Counts older than this are deleted. Longer than any limit's window. */
const KEEP_MS = 60 * 60_000;
/** Each copy of the API deletes old counts at most this often. */
const SWEEP_EVERY_MS = 60_000;

/**
 * A rate limit: at most `max` requests per key in each window of `windowMs`. The counts are kept in
 * the database, so every copy of the API shares them and a limit holds however many copies run
 * (ADR 123). Windows are fixed, starting on the minute (or the window's length), so a key can make
 * up to twice its most across the edge of two windows, which is still enough to slow guessing.
 *
 * The key is an address, or an address and an email. Only a hash of it is written, and each count
 * is deleted once it's an hour old.
 */
export function createRateLimiter(
  db: Database,
  { name, max, windowMs }: { name: string; max: number; windowMs: number },
) {
  let sweptAt = Number.NEGATIVE_INFINITY;

  return async (key: string, now = new Date()): Promise<boolean> => {
    const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
    const keyHash = createHash("sha256").update(key).digest("hex");
    const [row] = await db
      .insert(schema.rateLimits)
      .values({ name, keyHash, windowStart, count: 1 })
      .onConflictDoUpdate({
        target: [schema.rateLimits.name, schema.rateLimits.keyHash, schema.rateLimits.windowStart],
        set: { count: sql`${schema.rateLimits.count} + 1` },
      })
      .returning({ count: schema.rateLimits.count });
    if (now.getTime() - sweptAt >= SWEEP_EVERY_MS) {
      sweptAt = now.getTime();
      // Housekeeping. The request is already counted, so a failure here is logged, not answered.
      try {
        await db
          .delete(schema.rateLimits)
          .where(lt(schema.rateLimits.windowStart, new Date(now.getTime() - KEEP_MS)));
      } catch (error) {
        console.error(
          "Old rate limit counts couldn't be deleted:",
          error instanceof Error ? error.message : error,
        );
      }
    }
    return (row?.count ?? max + 1) <= max;
  };
}

/** What a route asks before it goes on: whether this key may make another request now. */
export type Allow = (key: string) => boolean | Promise<boolean>;
