import { CHAT_BACK_SECONDS, MAX_CHAT_LENGTH } from "@truman3/core";
import { type Database, recordEvent, schema, type Transaction } from "@truman3/db";
import { and, asc, eq, gt, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { pictureUrlOf } from "../feed/build.ts";
import type { PersonContext } from "../participants/session.ts";
import { chatState, moderateLines } from "./moderation.ts";

/**
 * The chat beside a stream (ADR 113). A line is content of kind "chat" under the stream's post.
 * A scripted line is one row for the study, timed in seconds into the stream. A line the
 * participant sends, or a beat makes, is a row in their world with the moment it was said.
 */

/** How far ahead scripted lines are sent, for the page to show each at its second. */
const CHAT_AHEAD_SECONDS = 60;

export const chatLineSchema = z.object({
  id: z.uuid(),
  /** How far into the stream it's said, in seconds. */
  at: z.number(),
  text: z.string(),
  /** A moderator removed it. It keeps its place, without its words (ADR 114). */
  removed: z.boolean().optional(),
  /** For a scripted line removed on a timer: when, in seconds into the stream. */
  removedAt: z.number().optional(),
  author: z.object({
    username: z.string(),
    name: z.string(),
    pictureUrl: z.string().nullable(),
    badge: z.string().optional(),
    moderator: z.boolean().optional(),
    isViewer: z.boolean(),
  }),
});
export type ChatLine = z.infer<typeof chatLineSchema>;

export const chatSchema = z.object({
  /** Scripted lines to show at their second: from where the page had got to, through a minute ahead. */
  scripted: z.array(chatLineSchema),
  /**
   * Lines made in this world in the last 30 seconds: the participant's own, and answers to them.
   * All of them, each time, since a line can be saved a while after the moment it carries, as
   * when a model takes its time. The page drops the ones it has, by ID.
   */
  arrived: z.array(chatLineSchema),
  /** Send this back with the next ask. */
  scriptedThrough: z.number(),
  /** What moderation is in force (ADR 114). The page applies it to the lines it already has. */
  moderation: z.object({
    /** IDs of lines a moderator has removed. */
    removed: z.array(z.uuid()),
    /**
     * Cast members timed out, in seconds into the stream. What they said before `from` is
     * cleared, and what they'd say from then until `until` doesn't show.
     */
    timeouts: z.array(z.object({ username: z.string(), from: z.number(), until: z.number() })),
    pinned: chatLineSchema.nullable(),
    /** The gap slow mode asks for, in seconds. 0 when it's off. */
    slowSeconds: z.number(),
    /** How long until the participant can chat, if a timeout or slow mode is holding them. */
    wait: z
      .object({
        seconds: z.number(),
        why: z.enum(["timeout", "slow"]),
        reason: z.string().optional(),
      })
      .nullable(),
  }),
});
export type Chat = z.infer<typeof chatSchema>;

/** What the page says it already has. */
export const chatAskSchema = z.object({ scriptedThrough: z.number().optional() });

interface Profile {
  name?: string;
  badge?: string;
  moderator?: boolean;
  picture?: string;
  conditionPictures?: Record<string, string>;
}

type Row = typeof schema.content.$inferSelect;

/** Rows as lines, with who said each, leaving out anyone the participant has blocked. */
async function asLines(
  db: Database,
  context: PersonContext,
  rows: readonly Row[],
  atOf: (row: Row) => number,
  mediaPublicUrl: string,
): Promise<ChatLine[]> {
  if (rows.length === 0) {
    return [];
  }
  const authors = await db
    .select()
    .from(schema.actors)
    .where(inArray(schema.actors.id, [...new Set(rows.map(({ authorActorId }) => authorActorId))]));
  const authorOf = new Map(authors.map((actor) => [actor.id, actor]));
  const blocked = new Set(
    (
      await db
        .select({ id: schema.actorRelations.targetActorId })
        .from(schema.actorRelations)
        .where(
          and(
            eq(schema.actorRelations.worldId, context.worldId),
            eq(schema.actorRelations.actorId, context.actorId),
            eq(schema.actorRelations.kind, "block"),
          ),
        )
    ).map(({ id }) => id),
  );
  return rows.flatMap((row) => {
    const actor = authorOf.get(row.authorActorId);
    if (!actor || blocked.has(actor.id)) {
      return [];
    }
    const profile = (actor.profile ?? {}) as Profile;
    return [
      {
        id: row.id,
        at: atOf(row),
        text: row.body,
        ...(row.removedOffsetMs !== null ? { removedAt: row.removedOffsetMs / 1000 } : {}),
        author: {
          username: actor.username,
          name: profile.name ?? actor.username,
          pictureUrl: pictureUrlOf(profile, context.conditionKey, mediaPublicUrl),
          ...(profile.badge ? { badge: profile.badge } : {}),
          ...(profile.moderator ? { moderator: true } : {}),
          isViewer: actor.id === context.actorId,
        },
      },
    ];
  });
}

/**
 * A live stream's chat, for its page: the scripted lines from where the page had got to through a
 * minute ahead, and what's been said in this world since it last asked. Someone arriving gets the
 * last 30 seconds' worth of each, and never anything from before that.
 */
export async function loadChat(
  db: Database,
  context: PersonContext,
  stream: { id: string; secondsIn: number; startedAt: Date },
  asked: z.infer<typeof chatAskSchema>,
  mediaPublicUrl: string,
  now: Date,
): Promise<Chat> {
  const earliest = stream.secondsIn - CHAT_BACK_SECONDS;
  // Whatever the page says, nothing from before they could have seen it.
  const from = Math.max(asked.scriptedThrough ?? earliest, earliest);
  const through = stream.secondsIn + CHAT_AHEAD_SECONDS;
  const scripted = (
    await db
      .select()
      .from(schema.content)
      .where(
        and(
          eq(schema.content.studyVersionId, context.studyVersionId),
          isNull(schema.content.worldId),
          eq(schema.content.kind, "chat"),
          eq(schema.content.parentId, stream.id),
          asked.scriptedThrough === undefined || from === earliest
            ? gte(schema.content.offsetMs, Math.round(from * 1000))
            : gt(schema.content.offsetMs, Math.round(from * 1000)),
          lte(schema.content.offsetMs, Math.round(through * 1000)),
        ),
      )
      .orderBy(asc(schema.content.offsetMs))
  ).filter(
    ({ conditions }) => conditions.length === 0 || conditions.includes(context.conditionKey),
  );

  const since = new Date(now.getTime() - CHAT_BACK_SECONDS * 1000);
  const arrived = await db
    .select()
    .from(schema.content)
    .where(
      and(
        eq(schema.content.worldId, context.worldId),
        eq(schema.content.kind, "chat"),
        eq(schema.content.parentId, stream.id),
        isNull(schema.content.withdrawnAt),
        // No later bound: a line is stamped as it's made, which can be a moment after this
        // request began.
        gt(schema.content.visibleAt, since),
      ),
    )
    .orderBy(asc(schema.content.visibleAt), asc(schema.content.id));

  const startMs = stream.startedAt.getTime();
  const atOf = (row: Row) =>
    row.worldId === null
      ? (row.offsetMs ?? 0) / 1000
      : Math.max(0, ((row.visibleAt?.getTime() ?? startMs) - startMs) / 1000);
  // What a moderator has done by now is applied before anything is sent, so a removed line's
  // words never reach the page.
  const state = await chatState(db, context, stream, now);
  const lines = async (rows: readonly Row[]) =>
    moderateLines(await asLines(db, context, rows, atOf, mediaPublicUrl), state, stream.secondsIn);
  // A pinned line is for the conditions it was written for, like any scripted line.
  const forThem = (row: Row) =>
    row.conditions.length === 0 || row.conditions.includes(context.conditionKey);
  const [pinned] = state.pinned && forThem(state.pinned) ? await lines([state.pinned]) : [];
  return {
    scripted: await lines(scripted),
    arrived: await lines(arrived),
    scriptedThrough: through,
    moderation: {
      removed: state.removed,
      timeouts: state.timeouts,
      pinned: pinned && !pinned.removed ? pinned : null,
      slowSeconds: state.slowSeconds,
      wait: state.wait,
    },
  };
}

/** What a participant sends to chat. */
export const chatSendSchema = z.object({ text: z.string().trim().min(1).max(MAX_CHAT_LENGTH) });

/** Thrown inside a transaction to undo it when the line turns out to be a repeat. */
class RepeatedLine extends Error {}

/** Why a line wasn't taken, and how long until one will be (ADR 114). */
export interface ChatRefusal {
  why: "timeout" | "slow";
  secondsLeft: number;
  reason?: string;
}

/** Thrown inside a transaction to undo it when a moderator's timeout or slow mode refuses the line. */
class RefusedLine extends Error {
  readonly refusal: ChatRefusal;
  constructor(refusal: ChatRefusal) {
    super("refused");
    this.refusal = refusal;
  }
}

/** The line a request made, if it has been sent before. */
async function lineOf(db: Database, context: PersonContext, clientEventId: string) {
  const [row] = await db
    .select({ line: schema.content })
    .from(schema.events)
    .innerJoin(schema.content, eq(schema.content.id, schema.events.targetContentId))
    .where(
      and(
        eq(schema.events.worldId, context.worldId),
        eq(schema.events.clientEventId, clientEventId),
        // Only a line, should the same ID have been used for something else.
        eq(schema.events.type, "content.created"),
        eq(schema.content.kind, "chat"),
      ),
    );
  return row?.line ?? null;
}

/**
 * Says something in a live stream's chat, as the participant. The same request sent again, as a
 * retry is, gives back the first line and says nothing new. `afterSaved` runs in the same
 * transaction, for whatever their line sets off. During a timeout, or inside slow mode's gap,
 * the line is refused and nothing is saved but a record that they tried (ADR 114).
 */
export async function sendChat(
  db: Database,
  context: PersonContext,
  stream: { id: string; secondsIn: number; startedAt: Date },
  { text, clientEventId }: { text: string; clientEventId: string },
  mediaPublicUrl: string,
  now: Date,
  afterSaved?: (tx: Transaction, lineId: string) => Promise<void>,
): Promise<ChatLine | { refused: ChatRefusal }> {
  const startMs = stream.startedAt.getTime();
  const asLine = async (row: Row) =>
    (
      await asLines(
        db,
        context,
        [row],
        (saved) => Math.max(0, ((saved.visibleAt?.getTime() ?? startMs) - startMs) / 1000),
        mediaPublicUrl,
      )
    )[0] as ChatLine;
  // A retry of a line that was taken gets that line, whatever has happened in chat since.
  const before = await lineOf(db, context, clientEventId);
  if (before) {
    return asLine(before);
  }
  try {
    await db.transaction(async (tx) => {
      // One line at a time for each person, so two sent at once can't both get past slow mode.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${context.actorId}))`);
      const { wait } = await chatState(tx, context, stream, now);
      if (wait) {
        throw new RefusedLine({
          why: wait.why,
          secondsLeft: wait.seconds,
          ...(wait.reason ? { reason: wait.reason } : {}),
        });
      }
      // The database gives it its ID, which rises with time, so lines said in the same moment
      // keep the order they were said in.
      const [made] = await tx
        .insert(schema.content)
        .values({
          studyVersionId: context.studyVersionId,
          worldId: context.worldId,
          authorActorId: context.actorId,
          kind: "chat",
          body: text,
          parentId: stream.id,
          visibleAt: now,
        })
        .returning({ id: schema.content.id });
      const id = made?.id as string;
      const recorded = await recordEvent(tx, {
        type: "content.created",
        payload: { kind: "chat", secondsIn: Math.max(0, Math.floor(stream.secondsIn)) },
        worldId: context.worldId,
        studyVersionId: context.studyVersionId,
        participantId: context.participantId,
        conditionId: context.conditionId,
        actorId: context.actorId,
        targetContentId: id,
        source: "participant",
        occurredAt: now,
        clientEventId,
      });
      if (!recorded) {
        throw new RepeatedLine();
      }
      await afterSaved?.(tx, id);
    });
  } catch (error) {
    if (error instanceof RefusedLine) {
      await recordEvent(db, {
        type: "stream.chat_refused",
        payload: {
          secondsIn: Math.max(0, Math.floor(stream.secondsIn)),
          why: error.refusal.why,
          secondsLeft: error.refusal.secondsLeft,
        },
        worldId: context.worldId,
        studyVersionId: context.studyVersionId,
        participantId: context.participantId,
        conditionId: context.conditionId,
        actorId: context.actorId,
        targetContentId: stream.id,
        source: "participant",
        occurredAt: now,
        // Without the request's own ID, which is kept for the line itself: the same request sent
        // again once the wait is over is taken.
      });
      return { refused: error.refusal };
    }
    if (!(error instanceof RepeatedLine)) {
      throw error;
    }
  }
  // The line this request made, now or the first time it was sent.
  const row = await lineOf(db, context, clientEventId);
  if (!row) {
    throw new Error("The chat line wasn't saved.");
  }
  return asLine(row);
}
