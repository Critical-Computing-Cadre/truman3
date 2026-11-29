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
  const hasMenu = !author.isViewer && (onReport || onBlock);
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
      <span className="break-words">{line.text}</span>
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

export function StreamChat({
  lines,
  onSend,
  onHeart,
  sending = false,
  ended = false,
  viewer,
  reportReasons = [],
  onReport,
  onBlock,
}: {
  lines: readonly ChatLineView[];
  onSend: (text: string) => void;
  onHeart: () => void;
  sending?: boolean;
  /** The stream is over, so nothing more can be said. */
  ended?: boolean;
  /** The participant, for the picture beside the box. */
  viewer?: { username: string; pictureUrl: string | null } | undefined;
  reportReasons?: readonly (readonly [string, string])[];
  /** Given where the study lets someone be reported, and blocked. */
  onReport?: (username: string, reason: string) => void;
  onBlock?: (username: string) => void;
}) {
  const [text, setText] = useState("");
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
    if (said) {
      onSend(said);
      setText("");
      following.current = true;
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
        <form
          onSubmit={send}
          data-testid="chat-box"
          className="flex items-center gap-2 border-t border-stone-200 bg-white p-2 max-md:sticky max-md:bottom-14"
        >
          {viewer && <Avatar seed={viewer.username} url={viewer.pictureUrl} size="h-7 w-7" />}
          <input
            aria-label="Send a message"
            value={text}
            maxLength={MAX_LENGTH}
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
            disabled={sending || text.trim() === ""}
            className="rounded-md bg-accent-fill px-3 py-1.5 text-sm font-semibold text-on-accent disabled:opacity-50"
          >
            Chat
          </button>
        </form>
      )}
    </section>
  );
}
