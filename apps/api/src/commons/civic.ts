import {
  civicOn,
  type Motion,
  type NewVote,
  type SeatDocument,
  type StudySettings,
  type Vote,
} from "@truman3/core";
import { type Database, recordEvent, schema } from "@truman3/db";
import { and, eq, isNull } from "drizzle-orm";

/**
 * The civic door (ADR 122): documents on seats, votes, and motions. The Long Commons sets them up,
 * people choose and raise, and Truman counts and records. It decides nothing: who won, or whether a
 * recall passed, is for the Long Commons.
 */

/** Whether the newest version of a grant's study turns on the civic door, for `about`. */
export async function civicOpenForStudy(db: Database, studyId: string): Promise<boolean> {
  const versions = await db
    .select({ settings: schema.studyVersions.settings, version: schema.studyVersions.version })
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.studyId, studyId));
  const newest = versions.sort((a, b) => b.version - a.version)[0];
  return newest !== undefined && civicOn(newest.settings as StudySettings);
}

export type VoteRow = typeof schema.worldVotes.$inferSelect;
type WorldTimes = Pick<
  typeof schema.worlds.$inferSelect,
  "id" | "closesAt" | "closedAt" | "simulated" | "studyVersionId" | "conditionId"
>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_A_PERSON = (who: string) =>
  `"${who}" isn't a person in this world. only names people, by their pseudonyms.`;

/**
 * The world's people, by pseudonym: its participants, and in a simulated world its stand-ins, who
 * play them. Only people vote and raise motions, and only people can be named in `only`.
 */
export async function peopleIn(
  db: Database,
  world: Pick<WorldTimes, "id" | "simulated">,
): Promise<Set<string>> {
  const members = await db
    .select({ participantId: schema.worldMemberships.participantId })
    .from(schema.worldMemberships)
    .where(
      and(eq(schema.worldMemberships.worldId, world.id), isNull(schema.worldMemberships.leftAt)),
    );
  const standIns = world.simulated
    ? await db
        .select({ actorId: schema.seats.actorId })
        .from(schema.seats)
        .where(
          and(
            eq(schema.seats.worldId, world.id),
            eq(schema.seats.kind, "stand-in"),
            isNull(schema.seats.removedAt),
          ),
        )
    : [];
  return new Set([
    ...members.map(({ participantId }) => participantId),
    ...standIns.map(({ actorId }) => actorId),
  ]);
}

/** Whether a pseudonym is a member of the world: one of its people, or any seat in it. */
async function isMember(
  db: Database,
  world: Pick<WorldTimes, "id" | "simulated">,
  pseudonym: string,
): Promise<boolean> {
  if ((await peopleIn(db, world)).has(pseudonym)) {
    return true;
  }
  if (!UUID.test(pseudonym)) {
    return false;
  }
  const [seat] = await db
    .select({ id: schema.seats.id })
    .from(schema.seats)
    .where(
      and(
        eq(schema.seats.worldId, world.id),
        eq(schema.seats.actorId, pseudonym),
        isNull(schema.seats.removedAt),
      ),
    );
  return seat !== undefined;
}

const DOOR_OFF =
  "This study doesn't turn on the civic door. It needs worlds: { made: on-request, civic: true }.";

/** Why the civic door is shut for the version a world runs, or null if it's open. */
async function doorShut(db: Database, studyVersionId: string): Promise<string | null> {
  const [version] = await db
    .select({ settings: schema.studyVersions.settings })
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.id, studyVersionId));
  return version && civicOn(version.settings as StudySettings) ? null : DOOR_OFF;
}

/** Why `only` can't be kept, or null: everyone it names has to be a person in the world. */
async function onlyProblem(
  db: Database,
  world: Pick<WorldTimes, "id" | "simulated">,
  only: readonly string[] | undefined,
): Promise<string | null> {
  if (!only) {
    return null;
  }
  const people = await peopleIn(db, world);
  const stranger = only.find((who) => !people.has(who));
  return stranger === undefined ? null : NOT_A_PERSON(stranger);
}

/** Whether a vote is open: not closed by a call, its world not closed, and before its time. */
export function voteState(vote: VoteRow, world: WorldTimes, now: Date): "open" | "closed" {
  const closed =
    vote.closedAt !== null ||
    world.closedAt !== null ||
    (world.closesAt !== null && now >= world.closesAt) ||
    now >= vote.closesAt;
  return closed ? "closed" : "open";
}

/** Each member's latest choice, counted: how many chose each choice, and how many chose at all. */
export function countsOf(
  vote: Pick<VoteRow, "items">,
  choices: readonly { actorId: string; itemId: string; choiceId: string }[],
): { voters: number; counts: Record<string, Record<string, number>> } {
  const counts = Object.fromEntries(
    vote.items.map((item) => [item.id, Object.fromEntries(item.choices.map(({ id }) => [id, 0]))]),
  ) as Record<string, Record<string, number>>;
  for (const { itemId, choiceId } of choices) {
    const item = counts[itemId];
    if (item && choiceId in item) {
      item[choiceId] = (item[choiceId] ?? 0) + 1;
    }
  }
  return { voters: new Set(choices.map(({ actorId }) => actorId)).size, counts };
}

/** A vote as the contract describes one, with its state and counts as they are now. */
export async function describeVote(
  db: Database,
  vote: VoteRow,
  world: WorldTimes,
  now: Date,
): Promise<Vote> {
  const choices = await db
    .select({
      actorId: schema.voteChoices.actorId,
      itemId: schema.voteChoices.itemId,
      choiceId: schema.voteChoices.choiceId,
    })
    .from(schema.voteChoices)
    .where(eq(schema.voteChoices.voteId, vote.id));
  return {
    id: vote.id,
    worldId: vote.worldId,
    title: vote.title,
    ...(vote.about ? { about: vote.about } : {}),
    items: vote.items,
    ...(vote.only ? { only: vote.only } : {}),
    ...(vote.needed !== null ? { needed: vote.needed } : {}),
    closesAt: vote.closesAt.toISOString(),
    state: voteState(vote, world, now),
    ...countsOf(vote, choices),
  };
}

/** A vote in this world, by its ID, or null. */
export async function findVote(
  db: Database,
  worldId: string,
  voteId: string,
): Promise<VoteRow | null> {
  if (!UUID.test(voteId)) {
    return null;
  }
  const [vote] = await db
    .select()
    .from(schema.worldVotes)
    .where(and(eq(schema.worldVotes.id, voteId), eq(schema.worldVotes.worldId, worldId)));
  return vote ?? null;
}

/** Something the platform did in a world, for events.csv. */
const platformEvent = (world: WorldTimes, now: Date) => ({
  worldId: world.id,
  studyVersionId: world.studyVersionId,
  conditionId: world.conditionId,
  source: "system" as const,
  occurredAt: now,
});

/** Opens a vote. Its closing time can't be after its world's. */
export async function openVote(
  db: Database,
  world: WorldTimes,
  asked: NewVote,
  now: Date,
): Promise<Vote | { problem: string }> {
  const shut = await doorShut(db, world.studyVersionId);
  if (shut) {
    return { problem: shut };
  }
  const closesAt = new Date(asked.closesAt);
  if (world.closesAt && closesAt > world.closesAt) {
    return { problem: `${asked.closesAt} is after this world closes.` };
  }
  if (closesAt <= now) {
    return { problem: `${asked.closesAt} has already passed by this world's clock.` };
  }
  if (asked.about !== undefined && !(await isMember(db, world, asked.about))) {
    return {
      problem: `"${asked.about}" isn't a member of this world. about names a person or a seat, by pseudonym.`,
    };
  }
  const problem = await onlyProblem(db, world, asked.only);
  if (problem) {
    return { problem };
  }
  const [vote] = await db
    .insert(schema.worldVotes)
    .values({
      worldId: world.id,
      title: asked.title,
      about: asked.about ?? null,
      items: asked.items,
      only: asked.only ?? null,
      needed: asked.needed ?? null,
      closesAt,
      // By the world's clock, as everything else about the vote is, so "unread" is right in a
      // simulated world too.
      createdAt: now,
    })
    .returning();
  if (!vote) {
    throw new Error("The vote wasn't saved.");
  }
  await recordEvent(db, {
    ...platformEvent(world, now),
    type: "vote.opened",
    payload: { voteId: vote.id },
  });
  return describeVote(db, vote, world, now);
}

/**
 * Closes a vote by a call. Closing one that's closed changes nothing, and two calls at once close
 * it once: only the update that finds it still open records the close.
 */
export async function closeVote(
  db: Database,
  world: WorldTimes,
  vote: VoteRow,
  now: Date,
): Promise<Vote> {
  if (voteState(vote, world, now) === "closed") {
    return describeVote(db, vote, world, now);
  }
  const closed = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.worldVotes)
      .set({ closedAt: now })
      .where(and(eq(schema.worldVotes.id, vote.id), isNull(schema.worldVotes.closedAt)))
      .returning();
    if (row) {
      await recordEvent(tx, {
        ...platformEvent(world, now),
        type: "vote.closed",
        payload: { voteId: vote.id },
      });
    }
    return row;
  });
  const [current] = closed
    ? [closed]
    : await db.select().from(schema.worldVotes).where(eq(schema.worldVotes.id, vote.id));
  return describeVote(db, current ?? vote, world, now);
}

/** Says what members may raise, replacing what was there, and answers it as given. */
export async function setMotions(
  db: Database,
  world: WorldTimes,
  motions: Motion[],
): Promise<{ motions: Motion[] } | { problem: string }> {
  const shut = await doorShut(db, world.studyVersionId);
  if (shut) {
    return { problem: shut };
  }
  for (const motion of motions) {
    const problem = await onlyProblem(db, world, motion.only);
    if (problem) {
      return { problem };
    }
  }
  const stored = motions.map(({ id, title, about, only }) => ({
    id,
    title,
    ...(about !== undefined ? { about } : {}),
    ...(only !== undefined ? { only } : {}),
  }));
  await db.update(schema.worlds).set({ motions: stored }).where(eq(schema.worlds.id, world.id));
  return { motions };
}

/** Puts a document on a seat, replacing any there. */
export async function setDocument(
  db: Database,
  world: WorldTimes,
  seatId: string,
  document: SeatDocument,
): Promise<{ problem: string } | null> {
  const shut = await doorShut(db, world.studyVersionId);
  if (shut) {
    return { problem: shut };
  }
  const problem = await onlyProblem(db, world, document.only);
  if (problem) {
    return { problem };
  }
  const stored = {
    title: document.title,
    text: document.text,
    ...(document.only !== undefined ? { only: document.only } : {}),
  };
  await db.update(schema.seats).set({ document: stored }).where(eq(schema.seats.id, seatId));
  return null;
}
