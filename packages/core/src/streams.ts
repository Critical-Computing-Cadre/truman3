import type { Stream } from "./feed.ts";
import { createRandom } from "./random.ts";

// A live stream site's arithmetic (ADR 112): where a stream is at a moment, from when the
// participant's visit started, and how many it says are watching.

/** How much of what's already been said in chat someone sees when they arrive, in seconds (ADR 113). */
export const CHAT_BACK_SECONDS = 30;

/** What moderation the page applies to the lines it has (ADR 114). */
export interface ChatModeration {
  /** IDs of lines a moderator has removed. */
  removed: readonly string[];
  /** Cast members timed out, in seconds into the stream. */
  timeouts: readonly { username: string; from: number; until: number }[];
}

interface ModeratedLine {
  id: string;
  at: number;
  text: string;
  removed?: boolean | undefined;
  /** For a scripted line a moderator removes on a timer: when, in seconds into the stream. */
  removedAt?: number | undefined;
  author: { username: string };
}

/**
 * Lines as moderation leaves them, `secondsIn` to the stream. A removed line keeps its place
 * without its words. When someone in the cast is timed out, what they'd said before is cleared
 * the same way, and what they were due to say during it isn't there at all. The server does this
 * to what it sends, and the page to what it already has.
 */
export function moderateLines<Line extends ModeratedLine>(
  lines: readonly Line[],
  { removed, timeouts }: ChatModeration,
  secondsIn: number,
): Line[] {
  const begun = timeouts.filter(({ from }) => from <= secondsIn);
  return lines.flatMap((line) => {
    const theirs = begun.filter(({ username }) => username === line.author.username);
    if (theirs.some(({ from, until }) => line.at >= from && line.at < until)) {
      return [];
    }
    const gone =
      line.removed ||
      removed.includes(line.id) ||
      (line.removedAt !== undefined && line.removedAt <= secondsIn) ||
      theirs.some(({ from }) => line.at < from);
    return [
      gone && !(line.removed && line.text === "") ? { ...line, text: "", removed: true } : line,
    ];
  });
}

/**
 * A stream's scripted chat as someone in a condition would have it at a moment: the lines said by
 * then, oldest first, with any a moderator was written to remove by then marked. It's what
 * `chat.csv` alone decides, for the builder to play back. What beats do isn't in it.
 */
export function chatAsSeen<
  Line extends {
    seconds: number;
    conditions: readonly string[];
    removedAt?: number | null | undefined;
  },
>(
  lines: readonly Line[],
  { condition, secondsIn }: { condition: string; secondsIn: number },
): (Line & { removed: boolean })[] {
  return lines
    .filter(
      ({ seconds, conditions }) =>
        seconds <= secondsIn && (conditions.length === 0 || conditions.includes(condition)),
    )
    .sort((a, b) => a.seconds - b.seconds)
    .map((line) => ({
      ...line,
      removed:
        line.removedAt !== undefined && line.removedAt !== null && line.removedAt <= secondsIn,
    }));
}

/** A moment in a stream as minutes and seconds, such as 1:05, for a researcher to read. */
export function formatStreamTime(seconds: number): string {
  // In tenths first, so 59.96 is 1:00 and not 0:59.10.
  const tenths = Math.round(seconds * 10);
  const whole = Math.floor(tenths / 10);
  const part = tenths % 10;
  const rest = `${String(whole % 60).padStart(2, "0")}${part > 0 ? `.${part}` : ""}`;
  return `${Math.floor(whole / 60)}:${rest}`;
}

/** Seconds into a stream from what a researcher typed: seconds (65) or minutes and seconds (1:05). */
export function parseStreamTime(text: string): number | null {
  const found = /^(?:(\d+):)?(\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!found) {
    return null;
  }
  const seconds = Number(found[2]);
  if (found[1] !== undefined && seconds >= 60) {
    return null;
  }
  return Number(found[1] ?? 0) * 60 + seconds;
}

export type StreamStatus = "upcoming" | "live" | "ended";

/**
 * Where a stream is. It began `minutesIn` before the visit started (or begins after, if that's
 * negative), and from there it runs on the real clock, whether or not anyone has its page open.
 * Once its length is used up it's over.
 */
export function streamAt(
  stream: Pick<Stream, "minutesIn">,
  seconds: number,
  visitStartedAt: Date,
  now: Date,
): { status: StreamStatus; startedAt: Date; secondsIn: number } {
  const startedAt = new Date(visitStartedAt.getTime() - stream.minutesIn * 60 * 1000);
  const secondsIn = (now.getTime() - startedAt.getTime()) / 1000;
  const status = secondsIn < 0 ? "upcoming" : secondsIn < seconds ? "live" : "ended";
  return { status, startedAt, secondsIn };
}

/** How often the count shown changes, in seconds. */
const WOBBLE_EVERY = 10;
/** How far it strays from the line between its two numbers. */
const WOBBLE = 0.02;

/**
 * The number watching at a moment in a stream: from its first number toward its second, with a
 * small wobble. The wobble comes from the seed and the moment alone, so a reload shows the same
 * count, and two worlds don't move in step.
 */
export function viewersAt(
  stream: Pick<Stream, "viewersFrom" | "viewersTo">,
  seed: number,
  secondsIn: number,
  seconds: number,
): number {
  const from = stream.viewersFrom;
  const to = stream.viewersTo ?? from;
  const through = seconds > 0 ? Math.min(1, Math.max(0, secondsIn / seconds)) : 0;
  const base = from + (to - from) * through;
  const step = Math.floor(Math.max(0, secondsIn) / WOBBLE_EVERY);
  const random = createRandom(seed * 7919 + step);
  const wobble = (random() * 2 - 1) * WOBBLE * base;
  return Math.max(0, Math.round(base + wobble));
}
