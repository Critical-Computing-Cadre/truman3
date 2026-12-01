import { type Placed, type Scheduled, type StudySettings, scheduledOn } from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { and, eq, inArray } from "drizzle-orm";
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
