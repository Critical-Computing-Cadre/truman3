import { CHAT_BACK_SECONDS, MAX_CHAT_LENGTH } from "@truman3/core";
import { type Database, recordEvent, schema, type Transaction } from "@truman3/db";
import { and, asc, eq, gt, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { pictureUrlOf } from "../feed/build.ts";
import type { PersonContext } from "../participants/session.ts";

/**
 * The chat beside a stream (ADR 113). A line is content of kind "chat" under the stream's post.
 * A scripted line is one row for the study, timed in seconds into the stream. A line the
 * participant sends, or a beat makes, is a row in their world with the moment it was said.
 */

/** How far ahead scripted lines are sent, for the page to show each at its second. */
const CHAT_AHEAD_SECONDS = 60;
/**
 * How far back from where the page had got to the server looks for lines made in this world. A
 * line can be saved a moment after the time it carries, and the page drops repeats by ID.
 */
const ARRIVED_OVERLAP_MS = 5000;

export const chatLineSchema = z.object({
  id: z.uuid(),
  /** How far into the stream it's said, in seconds. */
  at: z.number(),
  text: z.string(),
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
  /** Lines made in this world since the page last asked: the participant's own, and answers to them. */
  arrived: z.array(chatLineSchema),
  /** Send these back with the next ask. */
  scriptedThrough: z.number(),
  arrivedAfter: z.iso.datetime(),
});
export type Chat = z.infer<typeof chatSchema>;

/** What the page says it already has. */
export const chatAskSchema = z.object({
  scriptedThrough: z.number().optional(),
  arrivedAfter: z.iso.datetime().optional(),
});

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

  const back = new Date(now.getTime() - CHAT_BACK_SECONDS * 1000);
  const since = asked.arrivedAfter
    ? new Date(Math.max(Date.parse(asked.arrivedAfter) - ARRIVED_OVERLAP_MS, back.getTime()))
    : back;
  const arrived = await db
    .select()
    .from(schema.content)
    .where(
      and(
        eq(schema.content.worldId, context.worldId),
        eq(schema.content.kind, "chat"),
        eq(schema.content.parentId, stream.id),
        isNull(schema.content.withdrawnAt),
        gt(schema.content.visibleAt, since),
        lte(schema.content.visibleAt, now),
      ),
    )
    .orderBy(asc(schema.content.visibleAt), asc(schema.content.id));

  const startMs = stream.startedAt.getTime();
  return {
    scripted: await asLines(
      db,
      context,
      scripted,
      (row) => (row.offsetMs ?? 0) / 1000,
      mediaPublicUrl,
    ),
    arrived: await asLines(
      db,
      context,
      arrived,
      (row) => Math.max(0, ((row.visibleAt?.getTime() ?? startMs) - startMs) / 1000),
      mediaPublicUrl,
    ),
    scriptedThrough: through,
    arrivedAfter: now.toISOString(),
  };
}

/** What a participant sends to chat. */
export const chatSendSchema = z.object({ text: z.string().trim().min(1).max(MAX_CHAT_LENGTH) });

/** Thrown inside a transaction to undo it when the line turns out to be a repeat. */
class RepeatedLine extends Error {}

/**
 * Says something in a live stream's chat, as the participant. The same request sent again, as a
 * retry is, gives back the first line and says nothing new. `afterSaved` runs in the same
 * transaction, for whatever their line sets off.
 */
export async function sendChat(
  db: Database,
  context: PersonContext,
  stream: { id: string; secondsIn: number; startedAt: Date },
  { text, clientEventId }: { text: string; clientEventId: string },
  mediaPublicUrl: string,
  now: Date,
  afterSaved?: (tx: Transaction, lineId: string) => Promise<void>,
): Promise<ChatLine> {
  try {
    await db.transaction(async (tx) => {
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
    if (!(error instanceof RepeatedLine)) {
      throw error;
    }
  }
  // The line this request made, now or the first time it was sent.
  const [row] = await db
    .select({ line: schema.content })
    .from(schema.events)
    .innerJoin(schema.content, eq(schema.content.id, schema.events.targetContentId))
    .where(
      and(
        eq(schema.events.worldId, context.worldId),
        eq(schema.events.clientEventId, clientEventId),
      ),
    );
  if (!row) {
    throw new Error("The chat line wasn't saved.");
  }
  const startMs = stream.startedAt.getTime();
  const [line] = await asLines(
    db,
    context,
    [row.line],
    (saved) => Math.max(0, ((saved.visibleAt?.getTime() ?? startMs) - startMs) / 1000),
    mediaPublicUrl,
  );
  return line as ChatLine;
}
