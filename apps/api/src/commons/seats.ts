import { type NewSeat, type Seat, type SeatKind, worldState } from "@truman3/core";
import { type Database, schema, type Transaction } from "@truman3/db";
import { and, count, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { Grant } from "./grant.ts";
import { type MadeWorldRow, peopleIn } from "./worlds.ts";

/**
 * Seats: member accounts in a made world that something outside Truman acts as, through a commons
 * grant. A seat is an actor with the driver "outside", and never a participant. ADR 111.
 */

/** The most seats one world can have at a time. */
export const MAX_SEATS = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The same rule a participant's username follows. */
const USERNAME = /^[A-Za-z0-9_.-]{1,30}$/;

/** What a seat's profile can say: what a participant can set about themselves, in words. */
const profileSchema = z.strictObject({
  name: z.string().trim().max(100).optional(),
  bio: z.string().trim().max(500).optional(),
  location: z.string().trim().max(100).optional(),
});

export type SeatRow = typeof schema.seats.$inferSelect;

/** How many seats a world has that haven't been removed. */
export async function seatsIn(db: Database | Transaction, worldId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(schema.seats)
    .where(and(eq(schema.seats.worldId, worldId), isNull(schema.seats.removedAt)));
  return row?.total ?? 0;
}

/**
 * A seat in this grant's study. "removed" once it's been removed. Null for a made-up ID or another
 * study's seat, so a caller can't tell which of those it asked about.
 */
export async function findSeat(
  db: Database | Transaction,
  grant: Grant,
  seatId: string,
): Promise<SeatRow | "removed" | null> {
  if (!UUID.test(seatId)) {
    return null;
  }
  const [row] = await db
    .select({ seat: schema.seats })
    .from(schema.seats)
    .innerJoin(schema.worlds, eq(schema.worlds.id, schema.seats.worldId))
    .innerJoin(schema.studyVersions, eq(schema.studyVersions.id, schema.worlds.studyVersionId))
    .where(and(eq(schema.seats.id, seatId), eq(schema.studyVersions.studyId, grant.studyId)));
  if (!row) {
    return null;
  }
  return row.seat.removedAt ? "removed" : row.seat;
}

/** A seat as the contract describes one. */
export async function describeSeat(db: Database | Transaction, seat: SeatRow): Promise<Seat> {
  const [actor] = await db
    .select({ username: schema.actors.username, profile: schema.actors.profile })
    .from(schema.actors)
    .where(eq(schema.actors.id, seat.actorId));
  if (!actor) {
    throw new Error(`Seat ${seat.id} has no actor.`);
  }
  // An owner is named the way the record names them: a participant by their participant ID.
  const [owner] = seat.ownerActorId
    ? await db
        .select({ participantId: schema.actors.participantId })
        .from(schema.actors)
        .where(eq(schema.actors.id, seat.ownerActorId))
    : [];
  return {
    id: seat.id,
    worldId: seat.worldId,
    pseudonym: seat.actorId,
    username: actor.username,
    profile: actor.profile as Record<string, unknown>,
    kind: seat.kind as SeatKind,
    ...(seat.ownerActorId ? { owner: owner?.participantId ?? seat.ownerActorId } : {}),
    paused: seat.pausedAt !== null,
    ...(seat.document ? { document: seat.document } : {}),
  };
}

/** Makes a seat in a world, or says why it can't be. */
export async function makeSeat(
  db: Database,
  grant: Grant,
  world: MadeWorldRow,
  asked: NewSeat,
  now: Date,
): Promise<{ seat: SeatRow } | { problem: string; closed?: true }> {
  if (asked.kind === "stand-in" && !world.simulated) {
    return {
      problem:
        "A stand-in plays a participant, so it can only be in a simulated world. This world has real people, or is waiting for them.",
    };
  }
  if (!USERNAME.test(asked.username) || /^\.+$/.test(asked.username)) {
    return {
      problem: "A username is 1 to 30 letters, numbers, dots, dashes, or underscores.",
    };
  }
  const profile = profileSchema.safeParse(asked.profile);
  if (!profile.success) {
    return { problem: "A profile can have a name, a bio, and a location, each in words." };
  }

  return db.transaction(async (tx) => {
    // Locked, so two seats made at once can't both be the last one allowed.
    await tx.select().from(schema.worlds).where(eq(schema.worlds.id, world.id)).for("update");
    if (worldState(world, await peopleIn(tx, world.id), now) === "closed") {
      return { problem: "This world has closed.", closed: true as const };
    }
    if ((await seatsIn(tx, world.id)) >= MAX_SEATS) {
      return { problem: `A world can have at most ${MAX_SEATS} seats.` };
    }
    const [taken] = await tx
      .select({ id: schema.actors.id })
      .from(schema.actors)
      .where(
        and(
          eq(schema.actors.studyVersionId, world.studyVersionId),
          eq(schema.actors.username, asked.username),
          or(isNull(schema.actors.worldId), eq(schema.actors.worldId, world.id)),
        ),
      );
    if (taken) {
      return { problem: `Someone in this world is already called "${asked.username}".` };
    }

    let ownerActorId: string | null = null;
    if (asked.owner !== undefined) {
      const [owner] = UUID.test(asked.owner)
        ? await tx
            .select({ actorId: schema.worldMemberships.actorId })
            .from(schema.worldMemberships)
            .where(
              and(
                eq(schema.worldMemberships.worldId, world.id),
                eq(schema.worldMemberships.participantId, asked.owner),
                isNull(schema.worldMemberships.leftAt),
              ),
            )
        : [];
      // In a simulated world, stand-ins are the people, so one can own a seat too (contract 0.4).
      const [standIn] =
        !owner && world.simulated && UUID.test(asked.owner)
          ? await tx
              .select({ actorId: schema.seats.actorId })
              .from(schema.seats)
              .where(
                and(
                  eq(schema.seats.worldId, world.id),
                  eq(schema.seats.actorId, asked.owner),
                  eq(schema.seats.kind, "stand-in"),
                  isNull(schema.seats.removedAt),
                ),
              )
          : [];
      const found = owner ?? standIn;
      if (!found) {
        return { problem: "The owner has to be someone in this world, by their pseudonym." };
      }
      ownerActorId = found.actorId;
    }

    const [actor] = await tx
      .insert(schema.actors)
      .values({
        studyVersionId: world.studyVersionId,
        worldId: world.id,
        username: asked.username,
        profile: profile.data,
        driver: "outside",
      })
      .returning();
    if (!actor) {
      throw new Error("The seat's actor wasn't made.");
    }
    const [seat] = await tx
      .insert(schema.seats)
      .values({
        worldId: world.id,
        actorId: actor.id,
        kind: asked.kind,
        ownerActorId,
        madeByGrantId: grant.id,
      })
      .returning();
    if (!seat) {
      throw new Error("The seat wasn't made.");
    }
    return { seat };
  });
}

/** Pauses, resumes, or removes a seat. Removing is for good, and leaves what it wrote. */
export async function changeSeat(
  db: Database,
  seat: SeatRow,
  action: "pause" | "resume" | "remove",
  now: Date,
): Promise<SeatRow> {
  const change =
    action === "pause"
      ? { pausedAt: seat.pausedAt ?? now }
      : action === "resume"
        ? { pausedAt: null }
        : { removedAt: now };
  const [changed] = await db
    .update(schema.seats)
    .set(change)
    .where(eq(schema.seats.id, seat.id))
    .returning();
  if (!changed) {
    throw new Error("The seat wasn't changed.");
  }
  return changed;
}
