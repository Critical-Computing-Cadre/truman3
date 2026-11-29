import { type ChatModeration, moderateLines } from "@truman3/core";
import { type Database, schema, type Transaction } from "@truman3/db";
import { and, desc, eq, inArray, lte } from "drizzle-orm";
import type { PersonContext } from "../participants/session.ts";

/**
 * Moderation in a stream's chat (ADR 114). Each thing a moderator does is a row in
 * `notifications`, as removals and bans already are. Nothing else is kept: what's in force at a
 * moment is worked out here from the rows that have come due by then.
 */

type Row = typeof schema.content.$inferSelect;

export interface ChatState {
  /** IDs of this stream's lines a moderator has removed. */
  removed: string[];
  /** Cast members' timeouts, in seconds into the stream. */
  timeouts: { username: string; from: number; until: number }[];
  /** The line pinned above the chat, if there is one. */
  pinned: Row | null;
  /** The gap slow mode asks for, in seconds. 0 when it's off. */
  slowSeconds: number;
  /** How long until the participant can chat, if something is holding them. */
  wait: { seconds: number; why: "timeout" | "slow"; reason?: string } | null;
}

const TYPES = ["remove", "timeout", "pin", "slow"];

/** What moderation is in force in a stream's chat, for this participant, as of now. */
export async function chatState(
  db: Database | Transaction,
  context: PersonContext,
  stream: { id: string; startedAt: Date },
  now: Date,
): Promise<ChatState> {
  const rows = await db
    .select({ note: schema.notifications, target: schema.content })
    .from(schema.notifications)
    .leftJoin(schema.content, eq(schema.content.id, schema.notifications.targetContentId))
    .where(
      and(
        eq(schema.notifications.worldId, context.worldId),
        inArray(schema.notifications.type, TYPES),
        lte(schema.notifications.dueAt, now),
      ),
    )
    .orderBy(desc(schema.notifications.dueAt), desc(schema.notifications.id));
  const inThisChat = (target: Row | null): target is Row =>
    target?.kind === "chat" && target.parentId === stream.id;
  const endOf = ({ dueAt, amountMs }: { dueAt: Date; amountMs: number | null }) =>
    dueAt.getTime() + (amountMs ?? 0);

  const removed = [
    ...new Set(
      rows.flatMap(({ note, target }) =>
        note.type === "remove" && inThisChat(target) ? [target.id] : [],
      ),
    ),
  ];

  // The newest pin is the one that counts, and it can have run out, or its line been removed.
  const pin = rows.find(({ note, target }) => note.type === "pin" && inThisChat(target));
  const pinned =
    pin?.target &&
    !removed.includes(pin.target.id) &&
    (pin.note.amountMs === null || endOf(pin.note) > now.getTime())
      ? pin.target
      : null;

  const slow = rows.find(({ note }) => note.type === "slow" && note.targetContentId === stream.id);
  const slowSeconds = (slow?.note.amountMs ?? 0) / 1000;

  const timeoutRows = rows.filter(({ note }) => note.type === "timeout" && note.amountMs);
  const others = timeoutRows.filter(({ note }) => note.targetActorId !== context.actorId);
  const names = others.length
    ? await db
        .select({ id: schema.actors.id, username: schema.actors.username })
        .from(schema.actors)
        .where(
          inArray(
            schema.actors.id,
            others.flatMap(({ note }) => (note.targetActorId ? [note.targetActorId] : [])),
          ),
        )
    : [];
  const startMs = stream.startedAt.getTime();
  const timeouts = others
    .flatMap(({ note }) => {
      const username = names.find(({ id }) => id === note.targetActorId)?.username;
      return username
        ? [
            {
              username,
              from: (note.dueAt.getTime() - startMs) / 1000,
              until: (endOf(note) - startMs) / 1000,
            },
          ]
        : [];
    })
    .sort((a, b) => a.from - b.from);

  // The participant's own timeout comes first. Otherwise slow mode counts from their last line.
  const theirs = timeoutRows
    .filter(({ note }) => note.targetActorId === context.actorId && endOf(note) > now.getTime())
    .sort((a, b) => endOf(b.note) - endOf(a.note))[0];
  let wait: ChatState["wait"] = null;
  if (theirs) {
    wait = {
      seconds: Math.ceil((endOf(theirs.note) - now.getTime()) / 1000),
      why: "timeout",
      ...(theirs.note.reason ? { reason: theirs.note.reason } : {}),
    };
  } else if (slowSeconds > 0) {
    const [last] = await db
      .select({ at: schema.content.visibleAt })
      .from(schema.content)
      .where(
        and(
          eq(schema.content.worldId, context.worldId),
          eq(schema.content.authorActorId, context.actorId),
          eq(schema.content.kind, "chat"),
          eq(schema.content.parentId, stream.id),
        ),
      )
      .orderBy(desc(schema.content.visibleAt))
      .limit(1);
    const left = last?.at ? slowSeconds - (now.getTime() - last.at.getTime()) / 1000 : 0;
    if (left > 0) {
      wait = { seconds: Math.ceil(left), why: "slow" };
    }
  }
  return { removed, timeouts, pinned, slowSeconds, wait };
}

export { type ChatModeration, moderateLines };
