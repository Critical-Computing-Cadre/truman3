import { CHAT_BACK_SECONDS } from "@truman3/core";

// A live stream's chat in the export (ADR 113, ADR 114): what was said in a world, and what went
// by while someone was on a stream. Both are worked out from what's already kept. Nothing is
// recorded line by line as chat goes by.

export const CHAT_COLUMNS = [
  "participant_id",
  "world_id",
  "content_id",
  "stream_id",
  "stream_ref",
  "from",
  "author",
  "said_at",
  "seconds_in",
  "text",
  "beat",
  "removed_at",
];

export const CHAT_SEEN_COLUMNS = [
  "participant_id",
  "world_id",
  "stream_id",
  "joined_at",
  "content_id",
  "source_ref",
  "from",
  "author",
  "seconds_in",
  "removed_seconds_in",
  "pinned_seconds_in",
];

export interface ChatRow {
  id: string;
  sourceRef: string | null;
  worldId: string | null;
  authorActorId: string;
  offsetMs: number | null;
  removedOffsetMs: number | null;
  visibleAt: Date | null;
  conditions: string[];
}

export interface ChatSpell {
  actorId: string;
  joinedAt: Date;
  lastSeenAt: Date;
}

/** A moderator's removal, timeout or pin in a world (a row of `notifications`). */
export interface ChatNote {
  type: string;
  targetContentId: string | null;
  targetActorId: string | null;
  amountMs: number | null;
  dueAt: Date;
}

export interface SeenLine {
  line: ChatRow;
  /** How far into the stream it was said. */
  secondsIn: number;
  /** When it was removed, if it had been by the time they left. It can be before it was said. */
  removedSecondsIn: number | null;
  /** When it was pinned above the chat, if it was up there at some point while they were on. */
  pinnedSecondsIn: number | null;
}

/**
 * When a stream began, by the clock, from a spell of being on it. A spell keeps whole seconds, so
 * this can be up to a second late. It's for a spell whose visit can't be found.
 */
export const streamStartMs = (spell: { joinedAt: Date; joinedSecondsIn: number }) =>
  spell.joinedAt.getTime() - spell.joinedSecondsIn * 1000;

/** To a thousandth of a second, which is as fine as times are kept. */
export const seconds = (value: number) => Math.round(value * 1000) / 1000;

/**
 * When a line said in a world was removed by a moderator, or null. A removal still to come when
 * the export is made isn't one yet. If there were several, it's the first.
 */
export function removedAt(
  contentId: string,
  notes: readonly Pick<ChatNote, "type" | "targetContentId" | "dueAt">[],
  now: Date,
): Date | null {
  const due = notes
    .filter(
      ({ type, targetContentId, dueAt }) =>
        type === "remove" && targetContentId === contentId && dueAt.getTime() <= now.getTime(),
    )
    .map(({ dueAt }) => dueAt.getTime());
  return due.length > 0 ? new Date(Math.min(...due)) : null;
}

/**
 * The lines that went by in one spell of being on a stream: its scripted lines from 30 seconds
 * before they joined until they left, for their condition, and what was said in their world in
 * that time. A line by someone in the cast who was timed out when it was due isn't there, as it
 * wasn't in chat. A line pinned above the chat at some point while they were on is there whenever
 * it was said, since the pin kept it in front of them. Blocking isn't taken into account.
 */
export function linesSeen(
  spell: ChatSpell,
  {
    startMs,
    scripted,
    said,
    notes,
    condition,
  }: {
    /** When the stream began, by the clock. */
    startMs: number;
    /** The stream's scripted lines. */
    scripted: readonly ChatRow[];
    /** What was said on the stream in this world. */
    said: readonly ChatRow[];
    /** The world's removals and timeouts. */
    notes: readonly ChatNote[];
    condition: string;
  },
): SeenLine[] {
  const sinceStart = (at: Date) => (at.getTime() - startMs) / 1000;
  const joined = sinceStart(spell.joinedAt);
  const left = sinceStart(spell.lastSeenAt);
  const inForce = notes.filter(({ dueAt }) => dueAt.getTime() <= spell.lastSeenAt.getTime());
  const timeouts = inForce.flatMap((note) =>
    note.type === "timeout" && note.amountMs && note.targetActorId !== spell.actorId
      ? [
          {
            actorId: note.targetActorId,
            from: sinceStart(note.dueAt),
            until: sinceStart(note.dueAt) + note.amountMs / 1000,
          },
        ]
      : [],
  );

  const forThem = ({ conditions }: ChatRow) =>
    conditions.length === 0 || conditions.includes(condition);
  const everyLine = [
    ...scripted.map((line) => ({ line, at: (line.offsetMs ?? 0) / 1000 })),
    ...said.flatMap((line) => (line.visibleAt ? [{ line, at: sinceStart(line.visibleAt) }] : [])),
  ];
  /** When a moderator removed a line, if one had by the time they left. */
  const removalsOf = (line: ChatRow) => [
    ...(line.removedOffsetMs !== null && line.removedOffsetMs / 1000 <= left
      ? [line.removedOffsetMs / 1000]
      : []),
    ...inForce.flatMap((note) =>
      note.type === "remove" && note.targetContentId === line.id ? [sinceStart(note.dueAt)] : [],
    ),
  ];

  // The newest pin in this chat is the one that's up, until it runs out, another takes its place,
  // or its line is removed. One on a line for another condition takes the place and shows nothing.
  const lineById = new Map(everyLine.map(({ line }) => [line.id, line]));
  const pins = inForce
    .flatMap((note) => {
      const line =
        note.type === "pin" && note.targetContentId && lineById.get(note.targetContentId);
      return line ? [{ line, from: sinceStart(note.dueAt), amountMs: note.amountMs }] : [];
    })
    .sort((a, b) => a.from - b.from);
  const pinnedAt = new Map<string, number>();
  pins.forEach(({ line, from, amountMs }, index) => {
    const until = Math.min(
      amountMs === null ? Infinity : from + amountMs / 1000,
      pins[index + 1]?.from ?? Infinity,
      ...removalsOf(line),
    );
    if (forThem(line) && until > from && until > joined && !pinnedAt.has(line.id)) {
      pinnedAt.set(line.id, from);
    }
  });

  const candidates = everyLine.filter(
    ({ line, at }) =>
      forThem(line) && ((at >= joined - CHAT_BACK_SECONDS && at <= left) || pinnedAt.has(line.id)),
  );

  return candidates
    .flatMap(({ line, at }) => {
      const theirs = timeouts.filter(({ actorId }) => actorId === line.authorActorId);
      if (theirs.some(({ from, until }) => at >= from && at < until)) {
        return [];
      }
      const removals = [
        ...removalsOf(line),
        ...theirs.flatMap(({ from }) => (at < from ? [from] : [])),
      ];
      return [
        {
          line,
          secondsIn: seconds(at),
          removedSecondsIn: removals.length > 0 ? seconds(Math.min(...removals)) : null,
          pinnedSecondsIn: pinnedAt.has(line.id) ? seconds(pinnedAt.get(line.id) as number) : null,
        },
      ];
    })
    .sort((a, b) => a.secondsIn - b.secondsIn || a.line.id.localeCompare(b.line.id));
}
