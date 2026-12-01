import { type Placed, type Scheduled, type StudySettings, scheduledOn } from "@truman3/core";
import { type Database, recordEvent, schema } from "@truman3/db";
import { and, asc, eq, inArray, isNull, lte } from "drizzle-orm";
import type { SeatRow } from "./seats.ts";
import type { MadeWorldRow } from "./worlds.ts";

/**
 * The scheduled door (ADR 120). Something outside Truman places words under a seat's name at a set
 * time, or says which of the study's own watched items run in a world, and when. Nothing is written
 * here: each becomes a row in `watched_items`, which a catch-up writes when its time comes.
 */

const DOOR_OFF =
  "This study doesn't turn on the scheduled door. It needs worlds: { made: on-request, scheduled: true }.";

/** Whether the version a world runs turns on the scheduled door. */
export async function doorOpen(db: Database, studyVersionId: string): Promise<boolean> {
  const [version] = await db
    .select({ settings: schema.studyVersions.settings })
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.id, studyVersionId));
  return version !== undefined && scheduledOn(version.settings as StudySettings);
}

/** Whether the newest version of a grant's study turns on the scheduled door, for `about`. */
export async function doorOpenForStudy(db: Database, studyId: string): Promise<boolean> {
  const versions = await db
    .select({ settings: schema.studyVersions.settings, version: schema.studyVersions.version })
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.studyId, studyId));
  const newest = versions.sort((a, b) => b.version - a.version)[0];
  return newest !== undefined && scheduledOn(newest.settings as StudySettings);
}

const tooLate = (world: MadeWorldRow, at: string) =>
  Date.parse(at) > world.closesAt.getTime()
    ? `${at} is after this world closes, at ${world.closesAt.toISOString()}.`
    : null;

/** Places words under a seat's name at a set time. The same id in a world is placed once. */
export async function placeItem(
  db: Database,
  world: MadeWorldRow,
  seat: SeatRow,
  item: Placed,
): Promise<Placed | { problem: string }> {
  if (!(await doorOpen(db, world.studyVersionId))) {
    return { problem: DOOR_OFF };
  }
  const late = tooLate(world, item.at);
  if (late) {
    return { problem: late };
  }
  await db
    .insert(schema.watchedItems)
    .values({
      worldId: world.id,
      ref: item.id,
      source: "placed",
      actorId: seat.actorId,
      body: item.text,
      at: new Date(item.at),
    })
    .onConflictDoNothing({ target: [schema.watchedItems.worldId, schema.watchedItems.ref] });
  return item;
}

/** Says which of the study's own watched items run in a world, and when. All of them or none. */
export async function scheduleItems(
  db: Database,
  world: MadeWorldRow,
  items: Scheduled["items"],
): Promise<Scheduled | { problem: string }> {
  if (!(await doorOpen(db, world.studyVersionId))) {
    return { problem: DOOR_OFF };
  }
  const refs = [...new Set(items.map(({ id }) => id))];
  const scripts = refs.length
    ? await db
        .select()
        .from(schema.watchedScripts)
        .where(
          and(
            eq(schema.watchedScripts.studyVersionId, world.studyVersionId),
            inArray(schema.watchedScripts.ref, refs),
          ),
        )
    : [];
  const byRef = new Map(scripts.map((script) => [script.ref, script]));
  const missing = refs.filter((ref) => !byRef.has(ref));
  if (missing.length > 0) {
    return { problem: `This study's watched.csv has no item called ${missing.join(", ")}.` };
  }
  for (const { at } of items) {
    const late = tooLate(world, at);
    if (late) {
      return { problem: late };
    }
  }
  if (items.length > 0) {
    await db
      .insert(schema.watchedItems)
      .values(
        items.map(({ id, at }) => {
          const script = byRef.get(id) as (typeof scripts)[number];
          return {
            worldId: world.id,
            ref: id,
            source: "script",
            actorId: script.actorId,
            title: script.title,
            body: script.body,
            parentContentId: script.onContentId,
            at: new Date(at),
          };
        }),
      )
      .onConflictDoNothing({ target: [schema.watchedItems.worldId, schema.watchedItems.ref] });
  }
  return { items };
}

/** What a row says while one catch-up writes it, so no other can. Never seen outside its transaction. */
const BEING_WRITTEN = "being written";

type WorldTimes = Pick<
  typeof schema.worlds.$inferSelect,
  "opensAt" | "closesAt" | "closedAt" | "pausedAt" | "studyVersionId" | "conditionId"
>;
type SeatTimes = { pausedAt: Date | null; removedAt: Date | null };

/** Why an item due at `at` is never written, or null if it should be. */
function whyNot(world: WorldTimes, seat: SeatTimes | undefined, at: Date): string | null {
  if (world.closedAt && world.closedAt <= at) {
    return "its world was closed";
  }
  if (world.closesAt && world.closesAt < at) {
    return "its world had closed";
  }
  if (world.pausedAt && world.pausedAt <= at) {
    return "its world was paused";
  }
  if (seat?.removedAt && seat.removedAt <= at) {
    return "its seat was removed";
  }
  if (seat?.pausedAt && seat.pausedAt <= at) {
    return "its seat was paused";
  }
  return null;
}

/**
 * Writes every watched item in a world that has come due by `now`, by the world's clock: as content
 * by its seat or cast member, stamped at its own time, with an event marked `watched` in the record
 * through the content. An item whose seat or world was paused or gone when it came due is marked
 * skipped and never written. Each is written once, however many catch-ups run at the same time.
 * Returns how many it wrote.
 */
export async function writeDueItems(db: Database, worldId: string, now: Date): Promise<number> {
  const [world] = await db.select().from(schema.worlds).where(eq(schema.worlds.id, worldId));
  if (!world?.opensAt || now < world.opensAt) {
    return 0;
  }
  const due = await db
    .select()
    .from(schema.watchedItems)
    .where(
      and(
        eq(schema.watchedItems.worldId, worldId),
        isNull(schema.watchedItems.contentId),
        isNull(schema.watchedItems.skipped),
        lte(schema.watchedItems.at, now),
      ),
    )
    .orderBy(asc(schema.watchedItems.at), asc(schema.watchedItems.id));
  if (due.length === 0) {
    return 0;
  }
  const seats = await db
    .select({
      actorId: schema.seats.actorId,
      pausedAt: schema.seats.pausedAt,
      removedAt: schema.seats.removedAt,
    })
    .from(schema.seats)
    .where(eq(schema.seats.worldId, worldId));
  const seatOf = new Map(seats.map((seat) => [seat.actorId, seat]));

  let wrote = 0;
  for (const item of due) {
    const reason = whyNot(
      world,
      item.source === "placed" ? seatOf.get(item.actorId) : undefined,
      item.at,
    );
    const done = await db.transaction(async (tx) => {
      // Claiming the row waits for any other catch-up writing it, and finds it taken after.
      const [claimed] = await tx
        .update(schema.watchedItems)
        .set({ skipped: reason ?? BEING_WRITTEN })
        .where(
          and(
            eq(schema.watchedItems.id, item.id),
            isNull(schema.watchedItems.contentId),
            isNull(schema.watchedItems.skipped),
          ),
        )
        .returning({ id: schema.watchedItems.id });
      if (!claimed || reason) {
        return false;
      }
      const kind = item.parentContentId ? "comment" : "post";
      const [made] = await tx
        .insert(schema.content)
        .values({
          studyVersionId: world.studyVersionId,
          worldId,
          authorActorId: item.actorId,
          kind,
          body: item.body,
          ...(item.title ? { title: item.title } : {}),
          ...(item.parentContentId ? { parentId: item.parentContentId } : {}),
          visibleAt: item.at,
          watched: item.ref,
        })
        .returning({ id: schema.content.id });
      if (!made) {
        throw new Error(`Watched item ${item.ref} wasn't written.`);
      }
      await recordEvent(tx, {
        type: "content.created",
        payload: { kind },
        worldId,
        studyVersionId: world.studyVersionId,
        conditionId: world.conditionId,
        actorId: item.actorId,
        targetContentId: made.id,
        source: item.source === "placed" ? "researcher" : "script",
        occurredAt: item.at,
      });
      await tx
        .update(schema.watchedItems)
        .set({ contentId: made.id, skipped: null })
        .where(eq(schema.watchedItems.id, item.id));
      return true;
    });
    if (done) {
      wrote++;
    }
  }
  return wrote;
}

/**
 * Marks items that came due by `now` and weren't written as never to be, with why. Resuming a seat
 * or world does this first, so what came due while it was paused stays unwritten, even if no
 * catch-up ran during the pause.
 */
export async function skipDueItems(
  db: Database,
  where: { worldId: string; actorId?: string },
  now: Date,
  reason: string,
): Promise<void> {
  await db
    .update(schema.watchedItems)
    .set({ skipped: reason })
    .where(
      and(
        eq(schema.watchedItems.worldId, where.worldId),
        ...(where.actorId ? [eq(schema.watchedItems.actorId, where.actorId)] : []),
        isNull(schema.watchedItems.contentId),
        isNull(schema.watchedItems.skipped),
        lte(schema.watchedItems.at, now),
      ),
    );
}
