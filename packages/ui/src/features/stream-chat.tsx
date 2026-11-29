import { type FormEvent, useEffect, useRef, useState } from "react";
import { Avatar } from "../Avatar.tsx";

// The chat beside a stream, on a live stream site (ADR 113). Lines only ever add at the bottom.
// The page gives it the lines to show, and is told what the participant sends.

/** The longest a participant's own line can be, as on these sites. */
const MAX_LENGTH = 200;

export interface ChatLineView {
  id: string;
  /** How far into the stream it's said, in seconds. */
  at: number;
  text: string;
  /** A moderator removed it. It keeps its place, without its words (ADR 114). */
  removed?: boolean | undefined;
  /** For a scripted line removed on a timer: when, in seconds into the stream. */
  removedAt?: number | undefined;
  author: {
    username: string;
    name: string;
    pictureUrl: string | null;
    badge?: string;
    moderator?: boolean;
    isViewer: boolean;
  };
}

/** What's there, with what's new added at the bottom. A line it already has is dropped. */
export function mergeLines(have: ChatLineView[], incoming: readonly ChatLineView[]) {
  const known = new Set(have.map(({ id }) => id));
  const fresh = incoming.filter(({ id }) => !known.has(id));
  return fresh.length === 0 ? have : [...have, ...fresh];
}

/** How long after its second a scripted line can still be shown, in seconds. */
const STILL_FRESH = 30;

/**
 * Scripted lines whose second the stream has reached, and the ones still to come. A line whose
 * second passed more than half a minute ago is let go: the page was away, as in a tab left in the
 * background, and coming back is like arriving, with the last 30 seconds' worth.
 */
export function dueLines(waiting: readonly ChatLineView[], secondsIn: number) {
  if (!waiting.some(({ at }) => at <= secondsIn)) {
    return { due: [] as ChatLineView[], waiting: waiting as ChatLineView[] };
  }
  return {
    due: waiting.filter(({ at }) => at <= secondsIn && at >= secondsIn - STILL_FRESH),
    waiting: waiting.filter(({ at }) => at > secondsIn),
  };
}

function Line({
  line,
  reportReasons,
  onReport,
  onBlock,
}: {
  line: ChatLineView;
  reportReasons: readonly (readonly [string, string])[];
  onReport?: ((username: string, reason: string) => void) | undefined;
  onBlock?: ((username: string) => void) | undefined;
}) {
  const [open, setOpen] = useState<"menu" | "report" | null>(null);
  const { author } = line;
  const hasMenu = !author.isViewer && !line.removed && (onReport || onBlock);
  const item = "block w-full rounded px-2 py-1 text-left text-sm hover:bg-stone-100";
  return (
    <li className="group relative px-3 py-1 text-sm leading-snug hover:bg-stone-100">
      <span className={`font-semibold ${author.isViewer ? "text-accent" : ""}`}>{author.name}</span>
      {author.moderator && (
        <span className="ml-1 rounded bg-accent-fill px-1 text-[0.65rem] font-bold text-on-accent uppercase">
          Mod
        </span>
      )}
      {author.badge && (
        <span className="ml-1 rounded bg-stone-200 px-1 text-[0.65rem] font-semibold">
          {author.badge}
        </span>
      )}
      <span className="text-stone-500">: </span>
      {line.removed ? (
        <span className="text-stone-500 italic">message removed by a moderator</span>
      ) : (
        <span className="break-words">{line.text}</span>
      )}
      {hasMenu && (
        <button
          type="button"
          aria-label={`More about ${author.name}`}
          aria-expanded={open !== null}
          onClick={() => setOpen(open ? null : "menu")}
          className="absolute top-0.5 right-1 rounded px-1.5 text-stone-500 opacity-0 group-hover:opacity-100 focus:opacity-100 max-md:opacity-100"
        >
          ⋯
        </button>
      )}
      {open === "menu" && (
        <div className="absolute top-6 right-1 z-10 w-44 rounded-lg border border-stone-200 bg-white p-1 shadow-lg">
          {onReport && (
            <button type="button" className={item} onClick={() => setOpen("report")}>
              Report {author.name}
            </button>
          )}
          {onBlock && (
            <button
              type="button"
              className={item}
              onClick={() => {
                setOpen(null);
                onBlock(author.username);
              }}
            >
              Block {author.name}
            </button>
          )}
        </div>
      )}
      {open === "report" && onReport && (
        <div className="absolute top-6 right-1 z-10 w-64 rounded-lg border border-stone-200 bg-white p-1 shadow-lg">
          <p className="px-2 py-1 text-xs font-semibold text-stone-600">Why are you reporting?</p>
          {reportReasons.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={item}
              onClick={() => {
                setOpen(null);
                onReport(author.username, key);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

/** What's holding the participant from chatting, and until when by this device's clock (ADR 114). */
export interface ChatWait {
  untilMs: number;
  why: "timeout" | "slow";
  reason?: string | undefined;
}

/**
 * What the box is waiting for now, from what it was and what the server just said. Kept as it
 * was when the two agree to within an ask's own delay, so the countdown doesn't jump about. A
 * slow mode wait the page started itself, after a line, is kept, but never past the gap as it is
 * now, so it ends at once when slow mode is turned off.
 */
export function nextWait(
  had: ChatWait | null,
  held: { seconds: number; why: "timeout" | "slow"; reason?: string | undefined } | null,
  slowSeconds: number,
  nowMs: number,
): ChatWait | null {
  if (!held) {
    if (had?.why !== "slow" || slowSeconds <= 0 || had.untilMs <= nowMs) {
      return null;
    }
    const cap = nowMs + slowSeconds * 1000;
    return had.untilMs <= cap ? had : { untilMs: cap, why: "slow" };
  }
  const untilMs = nowMs + held.seconds * 1000;
  if (had && had.why === held.why && Math.abs(had.untilMs - untilMs) < 2000) {
    return had;
  }
  return { untilMs, why: held.why, ...(held.reason ? { reason: held.reason } : {}) };
}

/** A length of time as minutes and seconds, such as 1:05. */
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Seconds left of a wait, counted down each second. 0 once it's over, or when there's none. */
function useSecondsLeft(wait: ChatWait | null | undefined) {
  const untilMs = wait?.untilMs ?? 0;
  const left = () => Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(left);
  // biome-ignore lint/correctness/useExhaustiveDependencies: counted again whenever the wait changes.
  useEffect(() => {
    setSeconds(left());
    if (untilMs <= Date.now()) {
      return;
    }
    const timer = setInterval(() => {
      const now = left();
      setSeconds(now);
      if (now === 0) {
        clearInterval(timer);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [untilMs]);
  return seconds;
}

export function StreamChat({
  lines,
  onSend,
  onHeart,
  sending = false,
  ended = false,
  pinned,
  slowSeconds = 0,
  wait,
  viewer,
  reportReasons = [],
  onReport,
  onBlock,
}: {
  lines: readonly ChatLineView[];
  /** What they typed is kept if this returns a promise that fails, as when a line is refused. */
  onSend: (text: string) => unknown;
  onHeart: () => void;
  sending?: boolean;
  /** The stream is over, so nothing more can be said. */
  ended?: boolean;
  /** The message a moderator has pinned above the chat. */
  pinned?: ChatLineView | null | undefined;
  /** The gap slow mode asks for, in seconds. 0 when it's off. */
  slowSeconds?: number;
  /** A moderator's timeout, or slow mode's gap, that they're waiting out. */
  wait?: ChatWait | null | undefined;
  /** The participant, for the picture beside the box. */
  viewer?: { username: string; pictureUrl: string | null } | undefined;
  reportReasons?: readonly (readonly [string, string])[];
  /** Given where the study lets someone be reported, and blocked. */
  onReport?: (username: string, reason: string) => void;
  onBlock?: (username: string) => void;
}) {
  const [text, setText] = useState("");
  const secondsLeft = useSecondsLeft(wait);
  const held = secondsLeft > 0;
  const onItsWay = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  // Follows the newest line, unless they've scrolled up to read.
  const following = useRef(true);
  const count = lines.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the count is what says a line was added.
  useEffect(() => {
    const element = list.current;
    if (element && following.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [count]);

  const send = (event?: FormEvent) => {
    event?.preventDefault();
    const said = text.trim();
    // One at a time: Enter pressed again while a line is on its way doesn't send it twice.
    if (said && !held && !sending && !onItsWay.current) {
      following.current = true;
      const sent = onSend(said);
      if (sent instanceof Promise) {
        onItsWay.current = true;
        sent
          .then(
            () => setText((now) => (now.trim() === said ? "" : now)),
            () => {},
          )
          .finally(() => {
            onItsWay.current = false;
          });
      } else {
        setText("");
      }
    }
  };

  return (
    <section
      aria-label="Stream chat"
      className="flex h-full min-h-0 flex-col border-stone-200 bg-white md:border-l"
    >
      <h2 className="border-b border-stone-200 px-3 py-2 text-center text-xs font-semibold tracking-wide text-stone-600 uppercase">
        Stream chat
      </h2>
      {pinned && !pinned.removed && (
        <section
          aria-label="Pinned message"
          className="border-b border-stone-200 bg-stone-50 px-3 py-2 text-sm leading-snug"
        >
          <p className="text-[0.65rem] font-semibold tracking-wide text-stone-600 uppercase">
            Pinned
          </p>
          <p className="break-words">
            <span className="font-semibold">{pinned.author.name}</span>
            <span className="text-stone-500">: </span>
            {pinned.text}
          </p>
        </section>
      )}
      <ul
        ref={list}
        aria-live="polite"
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-y-auto py-2"
      >
        {lines.map((line) => (
          <Line
            key={line.id}
            line={line}
            reportReasons={reportReasons}
            onReport={onReport}
            onBlock={onBlock}
          />
        ))}
      </ul>
      {ended ? (
        <p className="border-t border-stone-200 p-3 text-center text-sm text-stone-600">
          The stream has ended.
        </p>
      ) : (
        <div className="border-t border-stone-200 bg-white max-md:sticky max-md:bottom-14">
          {held ? (
            <p role="status" className="px-3 pt-2 text-xs font-semibold text-stone-700">
              {wait?.why === "timeout"
                ? `A moderator timed you out for ${clock(secondsLeft)}.${wait.reason ? ` ${wait.reason}` : ""}`
                : `Slow mode: you can chat again in ${clock(secondsLeft)}`}
            </p>
          ) : (
            slowSeconds > 0 && (
              <p className="px-3 pt-2 text-xs text-stone-600">
                Slow mode: one message every {slowSeconds} seconds
              </p>
            )
          )}
          <form onSubmit={send} data-testid="chat-box" className="flex items-center gap-2 p-2">
            {viewer && <Avatar seed={viewer.username} url={viewer.pictureUrl} size="h-7 w-7" />}
            <input
              aria-label="Send a message"
              value={text}
              maxLength={MAX_LENGTH}
              disabled={held}
              placeholder="Send a message"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  send(event);
                }
              }}
              className="min-w-0 flex-1 rounded-md border border-stone-300 bg-white px-2 py-1.5 text-sm focus:border-accent"
            />
            {text.length > 0 && (
              <span className="w-7 text-right text-xs text-stone-500 tabular-nums">
                {MAX_LENGTH - text.length}
              </span>
            )}
            <button
              type="button"
              aria-label="Send a heart"
              onClick={onHeart}
              className="rounded-md px-2 py-1.5 text-lg leading-none hover:bg-stone-100"
            >
              <span aria-hidden="true">♥</span>
            </button>
            <button
              type="submit"
              disabled={sending || held || text.trim() === ""}
              className="rounded-md bg-accent-fill px-3 py-1.5 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              Chat
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
