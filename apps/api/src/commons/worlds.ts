import { randomInt } from "node:crypto";
import {
  madeOnRequest,
  type NewWorld,
  studySettingsSchema,
  type World,
  worldState,
} from "@truman3/core";
import { type Database, schema, type Transaction } from "@truman3/db";
import type { Writer } from "@truman3/writer";
import { and, count, eq, isNull, lte } from "drizzle-orm";
import { catchUp } from "../director/director.ts";
import { loadNobodyContext, loadSeatContext } from "../participants/session.ts";
import type { Grant } from "./grant.ts";
import { seatsIn } from "./seats.ts";
import { atWorldTime } from "./world-clock.ts";

/** Worlds made on request through a commons grant: making one, and saying how it is. ADR 110. */

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_SEED = 2 ** 31;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type WorldRow = typeof schema.worlds.$inferSelect;
/** A world's row, with the columns every made world has filled in. */
export type MadeWorldRow = WorldRow & {
  size: number;
  opensAt: Date;
  arrivalsCloseAt: Date;
  closesAt: Date;
  conditionId: string;
};

export const isMade = (world: WorldRow): world is MadeWorldRow =>
  world.size !== null &&
  world.opensAt !== null &&
  world.arrivalsCloseAt !== null &&
  world.closesAt !== null &&
  world.conditionId !== null;

/**
 * A made world in this grant's study. Null for a made-up ID, another study's world, and a world
 * that wasn't made on request, so a caller can't tell which of those it asked about.
 */
export async function findMadeWorld(
  db: Database | Transaction,
  grant: Grant,
  worldId: string,
  lock = false,
): Promise<MadeWorldRow | null> {
  if (!UUID.test(worldId)) {
    return null;
  }
  const query = db
    .select({ world: schema.worlds })
    .from(schema.worlds)
    .innerJoin(schema.studyVersions, eq(schema.studyVersions.id, schema.worlds.studyVersionId))
    .where(and(eq(schema.worlds.id, worldId), eq(schema.studyVersions.studyId, grant.studyId)));
  const [row] = await (lock ? query.for("update", { of: schema.worlds }) : query);
  return row && isMade(row.world) ? row.world : null;
}

/**
 * What time it is in a world. A simulated world has a time of its own, which its caller moves.
 * Any other is on the real time. ADR 116.
 */
export const timeIn = (world: Pick<WorldRow, "simulated" | "clockAt">, real: Date): Date =>
  world.simulated && world.clockAt ? world.clockAt : real;

/** How many people are in a world now. Seats don't count. */
export async function peopleIn(db: Database | Transaction, worldId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(schema.worldMemberships)
    .where(
      and(eq(schema.worldMemberships.worldId, worldId), isNull(schema.worldMemberships.leftAt)),
    );
  return row?.total ?? 0;
}

/** A made world as the contract describes one, at the real time given or at its own. */
export async function describeWorld(
  db: Database | Transaction,
  world: MadeWorldRow,
  real: Date,
): Promise<World> {
  const now = timeIn(world, real);
  const [found] = await db
    .select({
      slug: schema.studies.slug,
      version: schema.studyVersions.version,
      arm: schema.conditions.key,
    })
    .from(schema.studyVersions)
    .innerJoin(schema.studies, eq(schema.studies.id, schema.studyVersions.studyId))
    .innerJoin(schema.conditions, eq(schema.conditions.id, world.conditionId))
    .where(eq(schema.studyVersions.id, world.studyVersionId));
  if (!found) {
    throw new Error(`World ${world.id} has no version or condition.`);
  }
  const people = await peopleIn(db, world.id);
  return {
    id: world.id,
    studyVersion: `${found.slug}@${found.version}`,
    arm: found.arm,
    values: world.values,
    size: world.size,
    opensAt: world.opensAt.toISOString(),
    arrivalsCloseAt: world.arrivalsCloseAt.toISOString(),
    closesAt: world.closesAt.toISOString(),
    simulated: world.simulated,
    state: worldState(world, people, now),
    people,
    seats: await seatsIn(db, world.id),
    now: now.toISOString(),
  };
}

/** Makes a world as asked, or says why it can't be. */
export async function makeWorld(
  db: Database,
  grant: Grant,
  asked: NewWorld,
  { simulation = false }: { simulation?: boolean } = {},
): Promise<{ world: MadeWorldRow } | { problem: string; wrongStudy?: true }> {
  if (asked.simulated && !simulation) {
    return {
      problem:
        "This Truman doesn't run simulated worlds. A simulation copy does: one started with SIMULATION=true, which no participant is sent to.",
    };
  }
  const [, slug, number] = /^(.+)@(\d+)$/.exec(asked.studyVersion) ?? [];
  if (!slug || !number) {
    return { problem: 'studyVersion names a saved version as "slug@number", like "commons@1".' };
  }
  if (slug !== grant.studySlug) {
    return {
      problem: `This grant is for the study "${grant.studySlug}", not "${slug}".`,
      wrongStudy: true,
    };
  }
  const [version] = await db
    .select()
    .from(schema.studyVersions)
    .where(
      and(
        eq(schema.studyVersions.studyId, grant.studyId),
        eq(schema.studyVersions.version, Number(number)),
      ),
    );
  if (!version?.frozenAt) {
    return { problem: `"${slug}" has no saved version ${number}.` };
  }
  const settings = studySettingsSchema.parse(version.settings);
  if (!madeOnRequest(settings)) {
    return {
      problem:
        'This version doesn\'t have its worlds made on request. Its study.yaml needs "worlds: { made: on-request }".',
    };
  }
  const [condition] = await db
    .select()
    .from(schema.conditions)
    .where(
      and(eq(schema.conditions.studyVersionId, version.id), eq(schema.conditions.key, asked.arm)),
    );
  if (!condition) {
    return { problem: `This version has no condition called "${asked.arm}".` };
  }
  const opensAt = new Date(asked.opensAt);
  const closesAt = new Date(asked.closesAt);
  const { days } = settings.length;
  if (closesAt.getTime() > opensAt.getTime() + days * DAY_MS) {
    return {
      problem: `This study runs for ${days} ${days === 1 ? "day" : "days"}, so a world can't stay open longer.`,
    };
  }
  const [world] = await db
    .insert(schema.worlds)
    .values({
      studyVersionId: version.id,
      mode: "shared",
      seed: randomInt(MAX_SEED),
      // Its study time starts when it opens, for everyone, whenever they arrive.
      startedAt: opensAt,
      conditionId: condition.id,
      size: asked.size,
      opensAt,
      arrivalsCloseAt: new Date(asked.arrivalsCloseAt),
      closesAt,
      values: asked.values,
      madeByGrantId: grant.id,
      // A simulated world starts at its opening time, and stays there until its clock is moved.
      ...(asked.simulated ? { simulated: true, clockAt: opensAt } : {}),
    })
    .returning();
  if (!world || !isMade(world)) {
    throw new Error("The world wasn't made.");
  }
  return { world };
}

/** Pauses, resumes, or closes a world. Each is fine to repeat. A closed world stays closed. */
export async function changeWorld(
  db: Database,
  world: MadeWorldRow,
  action: "pause" | "resume" | "close",
  now: Date,
): Promise<MadeWorldRow | "closed"> {
  const closed = world.closedAt !== null || now >= world.closesAt;
  if (closed) {
    return action === "close" ? world : "closed";
  }
  const change =
    action === "pause"
      ? { pausedAt: world.pausedAt ?? now }
      : action === "resume"
        ? { pausedAt: null }
        : { closedAt: now };
  const [changed] = await db
    .update(schema.worlds)
    .set(change)
    .where(eq(schema.worlds.id, world.id))
    .returning();
  if (!changed || !isMade(changed)) {
    throw new Error("The world wasn't changed.");
  }
  return changed;
}

/**
 * Whether this database holds simulated worlds. Only a simulation copy may serve one that does:
 * any other server would read those worlds on the real time. ADR 116.
 */
export async function hasSimulatedWorlds(db: Database): Promise<boolean> {
  const [found] = await db
    .select({ id: schema.worlds.id })
    .from(schema.worlds)
    .where(eq(schema.worlds.simulated, true))
    .limit(1);
  return found !== undefined;
}

/**
 * What's under way in each simulated world on this copy of the API: moves of its clock, and what
 * its seats do and look at. They happen one at a time. A move decides the beats that came due,
 * and so does a seat acting or loading a feed. Two doing that at once could decide a reply before
 * the post it replies to, or take a beat the other was still deciding for one that got stuck, and
 * do it twice.
 */
const moving = new Map<string, Promise<unknown>>();

/** Runs something in a simulated world after whatever is under way there has finished. */
export function inTurn<T>(worldId: string, run: () => Promise<T>): Promise<T> {
  const turn = (moving.get(worldId) ?? Promise.resolve()).catch(() => {}).then(run);
  moving.set(worldId, turn);
  return turn.finally(() => {
    if (moving.get(worldId) === turn) {
      moving.delete(worldId);
    }
  });
}
/** More rounds of catching up than any move could need. Past it, something is going round. */
const MAX_ROUNDS = 10_000;

/**
 * Moves a simulated world's clock forward to `to`, and has everything that came due on the way
 * happen: the cast's beats, oldest first, each stamped with the time it was due. Moving to where
 * the clock already is does nothing more. One world's moves happen one after the other, and
 * nothing here touches another world. ADR 116.
 */
export function moveClock(
  db: Database,
  grant: Grant,
  worldId: string,
  to: Date,
  { writer = null }: { writer?: Writer | null } = {},
): Promise<MadeWorldRow | "not-found" | "not-simulated" | "backwards"> {
  return inTurn(worldId, () => moveNow(db, grant, worldId, to, writer));
}

async function moveNow(
  db: Database,
  grant: Grant,
  worldId: string,
  to: Date,
  writer: Writer | null,
): Promise<MadeWorldRow | "not-found" | "not-simulated" | "backwards"> {
  const moved = await db.transaction(async (tx) => {
    const world = await findMadeWorld(tx, grant, worldId, true);
    if (!world) {
      return "not-found" as const;
    }
    if (!world.simulated || !world.clockAt) {
      return "not-simulated" as const;
    }
    if (to.getTime() < world.clockAt.getTime()) {
      return "backwards" as const;
    }
    const [changed] = await tx
      .update(schema.worlds)
      .set({ clockAt: to })
      .where(eq(schema.worlds.id, world.id))
      .returning();
    if (!changed || !isMade(changed)) {
      throw new Error("The world's clock wasn't moved.");
    }
    return changed;
  });
  if (typeof moved === "string") {
    return moved;
  }
  // The cast does nothing in a world once it has closed, however far its clock goes.
  const until = new Date(
    Math.min(to.getTime(), moved.closesAt.getTime(), moved.closedAt?.getTime() ?? Infinity),
  );
  const context = await loadNobodyContext(db, moved.id);
  if (!context) {
    throw new Error(`World ${moved.id} has no condition.`);
  }
  await atWorldTime(until, async () => {
    // A catch-up decides a bounded number of beats, and a long move can pass more than that.
    for (let round = 0; ; round++) {
      if (round >= MAX_ROUNDS) {
        throw new Error(`World ${moved.id} still has beats due after ${MAX_ROUNDS} catch-ups.`);
      }
      await catchUp(db, context, { now: until, writer, mayWrite: true });
      const [due] = await db
        .select({ id: schema.beatRuns.id })
        .from(schema.beatRuns)
        .where(
          and(
            eq(schema.beatRuns.worldId, moved.id),
            eq(schema.beatRuns.status, "pending"),
            lte(schema.beatRuns.dueAt, until),
          ),
        )
        .limit(1);
      if (!due) {
        break;
      }
    }
    // Stand-ins play the participants, so each is asked the questions due for it (ADR 121). A
    // paused one is caught up too, so what came due while it was paused is decided then, as
    // someone who's left, and never asked after it's resumed.
    const standIns = await db
      .select({ id: schema.seats.id })
      .from(schema.seats)
      .where(
        and(
          eq(schema.seats.worldId, moved.id),
          eq(schema.seats.kind, "stand-in"),
          isNull(schema.seats.removedAt),
        ),
      );
    for (const { id } of standIns) {
      const as = await loadSeatContext(db, id);
      if (as) {
        await catchUp(db, as, { now: until, writer, mayWrite: true });
      }
    }
  });
  return moved;
}
