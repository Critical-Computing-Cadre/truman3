import {
  type ActorKind,
  classOf,
  EVENT_CLASSES,
  type EventType,
  type RecordEvent,
  type RecordPage,
} from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { and, asc, eq, gt, inArray, isNotNull, lte } from "drizzle-orm";

/**
 * The record: what happened in one made world, oldest first, for something outside Truman to
 * read a page at a time. Events are numbered as they're saved (see migration 0078), so reading
 * on from a cursor never misses one. People are named by pseudonym only. ADR 111.
 */

/** The kinds of event that are something a member did in the community. The rest are left out. */
const IN_THE_RECORD = (Object.keys(EVENT_CLASSES) as EventType[]).filter(
  (type) => EVENT_CLASSES[type] !== null,
);

/**
 * What never leaves in a payload, whatever kind of event it's in: what could identify someone, and
 * what they wrote for a moderator or the research team and not for the community (words a rule
 * stopped, an appeal, a report's reason, answers to the study's questions).
 */
const NEVER = new Set([
  "ipAddress",
  "device",
  "browser",
  "os",
  "externalId",
  "unpostedText",
  "text",
  "reason",
  "answers",
]);

const KIND_OF_DRIVER: Record<string, ActorKind> = {
  human: "participant",
  withdrawn: "participant",
  scripted: "cast",
  llm: "cast",
};

export async function readRecord(
  db: Database,
  worldId: string,
  { after, limit, now }: { after: number; limit: number; now: Date },
): Promise<RecordPage> {
  const rows = await db
    .select({
      event: schema.events,
      driver: schema.actors.driver,
      seatKind: schema.seats.kind,
    })
    .from(schema.events)
    .leftJoin(schema.actors, eq(schema.actors.id, schema.events.actorId))
    .leftJoin(schema.seats, eq(schema.seats.actorId, schema.events.actorId))
    .where(
      and(
        eq(schema.events.worldId, worldId),
        isNotNull(schema.events.recordSeq),
        gt(schema.events.recordSeq, after),
        inArray(schema.events.type, IN_THE_RECORD),
      ),
    )
    .orderBy(asc(schema.events.recordSeq))
    .limit(limit);

  // What an event made, for its words as they are now.
  const made = rows.flatMap(({ event }) =>
    event.type === "content.created" && event.targetContentId ? [event.targetContentId] : [],
  );
  const content = made.length
    ? await db
        .select({
          id: schema.content.id,
          title: schema.content.title,
          body: schema.content.body,
          withdrawnAt: schema.content.withdrawnAt,
          parentId: schema.content.parentId,
          watched: schema.content.watched,
        })
        .from(schema.content)
        .where(inArray(schema.content.id, made))
    : [];
  const removed = made.length
    ? await db
        .select({ id: schema.notifications.targetContentId })
        .from(schema.notifications)
        .where(
          and(
            eq(schema.notifications.type, "remove"),
            inArray(schema.notifications.targetContentId, made),
            lte(schema.notifications.dueAt, now),
          ),
        )
    : [];
  // Who something was done to, named the way their own events name them.
  const targeted = rows.flatMap(({ event }) => (event.targetActorId ? [event.targetActorId] : []));
  const targets = targeted.length
    ? await db
        .select({ id: schema.actors.id, participantId: schema.actors.participantId })
        .from(schema.actors)
        .where(inArray(schema.actors.id, targeted))
    : [];
  const pseudonymOf = new Map(targets.map(({ id, participantId }) => [id, participantId ?? id]));
  const contentById = new Map(content.map((item) => [item.id, item]));
  const removedIds = new Set(removed.map(({ id }) => id));

  const events: RecordEvent[] = rows.map(({ event, driver, seatKind }) => {
    const type = event.type as EventType;
    // A stand-in isn't a person, so what it answered stays in, for measures taken by asking
    // (ADR 121). A participant's answers never leave.
    const standInAnswer = type === "question.answered" && seatKind === "stand-in";
    const payload = Object.fromEntries(
      Object.entries(event.payload as Record<string, unknown>).filter(
        ([key]) => !NEVER.has(key) || (standInAnswer && key === "answers"),
      ),
    );
    let wiped = false;
    // What it made says what it replies to, and whether the measures watch it, even once wiped.
    const made =
      type === "content.created" && event.targetContentId
        ? contentById.get(event.targetContentId)
        : undefined;
    if (type === "content.created" && event.targetContentId) {
      const item = made;
      wiped = !item || item.withdrawnAt !== null || removedIds.has(event.targetContentId);
      if (item && !wiped) {
        payload.text = item.body ?? "";
        if (item.title) {
          payload.title = item.title;
        }
      }
    }
    // Someone who withdrew has no participant on the row any more, so the event says who.
    const withdrawn = type === "member.withdrawn" ? (payload.pseudonym as string) : null;
    delete payload.pseudonym;
    const kind: ActorKind = !event.actorId
      ? "platform"
      : driver === "outside"
        ? ((seatKind as ActorKind | null) ?? "resident")
        : (KIND_OF_DRIVER[driver ?? ""] ?? "cast");
    // A choice in a vote, and a motion raised, are about the vote or motion they name (ADR 122).
    const civicTarget =
      type === "vote.cast"
        ? { type: "vote", id: String((event.payload as { voteId: string }).voteId) }
        : type === "motion.raised"
          ? { type: "motion", id: String((event.payload as { motionId: string }).motionId) }
          : undefined;
    const target = civicTarget
      ? civicTarget
      : event.targetContentId
        ? { type: "content", id: event.targetContentId }
        : event.targetActorId
          ? { type: "member", id: pseudonymOf.get(event.targetActorId) ?? event.targetActorId }
          : undefined;
    return {
      id: String(event.id),
      cursor: String(event.recordSeq),
      worldId: event.worldId,
      at: event.occurredAt.toISOString(),
      actor: {
        pseudonym: withdrawn ?? event.participantId ?? event.actorId ?? "platform",
        kind,
      },
      action: type,
      class: classOf(type, event.payload) ?? "look",
      ...(target ? { target } : {}),
      ...(made?.parentId ? { inReplyTo: { type: "content", id: made.parentId } } : {}),
      ...(made?.watched ? { watched: made.watched } : {}),
      payload,
      wiped,
    };
  });
  return { events, next: events.at(-1)?.cursor ?? null };
}
