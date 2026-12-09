import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { chatAsSeen, formatStreamTime, parseStreamTime } from "@truman3/core";
import { type FormEvent, type RefObject, useEffect, useRef, useState } from "react";
import { type DraftChat, type DraftInfo, get } from "../api.ts";
import { Crumbs, DraftCrumbs } from "../components/PageHead.tsx";
import { SavedCheckbox } from "../components/SavedCheckbox.tsx";
import { type DraftEdits, SaveStatus, useDraftEdits, useDraftPresence } from "./DraftPage.tsx";

const LABEL = "flex flex-col gap-1 text-xs font-medium text-stone-600";
const INPUT = "rounded border border-stone-300 px-2 py-1 text-sm font-normal text-stone-900";
/** The most text a scripted line can have. */
const MAX_TEXT = 500;
/** How many of the newest lines the playback keeps on screen, as a real chat scrolls the rest away. */
const SHOWN = 200;

type Line = DraftChat["lines"][number];
type Actor = DraftInfo["actors"][number];

/** A time a researcher types, saved when they click away, and put back if it isn't a time. */
function TimeField({
  label,
  seconds,
  optional = false,
  disabled,
  onSave,
  onProblem,
}: {
  label: string;
  seconds: number | null;
  optional?: boolean;
  disabled: boolean;
  onSave: (seconds: number | null) => void;
  onProblem: (message: string | null) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const shown = seconds === null ? "" : formatStreamTime(seconds);
  return (
    <label className={LABEL}>
      {label}
      <input
        disabled={disabled}
        value={typed ?? shown}
        placeholder={optional ? "Never" : "0:00"}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={() => {
          if (typed === null) {
            return;
          }
          const parsed = typed.trim() === "" && optional ? null : parseStreamTime(typed);
          if (parsed === null && !(typed.trim() === "" && optional)) {
            onProblem("Use minutes:seconds, like 1:05, or seconds, like 65.");
            return;
          }
          onProblem(null);
          setTyped(null);
          if (parsed !== seconds) {
            onSave(parsed);
          }
        }}
        className={`${INPUT} w-24`}
      />
    </label>
  );
}

/** One line in the list. It opens to be changed, one at a time, so a long chat stays light. */
function LineRow({
  line,
  length,
  open,
  onOpen,
  onSeek,
  info,
  edits,
}: {
  line: Line;
  /** How long the stream's video is, in seconds, or 0 if it has none yet. */
  length: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  onSeek: (seconds: number) => void;
  info: DraftInfo;
  edits: DraftEdits;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  // Kept here between saves, so ticking two boxes quickly doesn't lose the first: each save sends
  // the whole list, and the line as fetched is a moment behind.
  const [picked, setPicked] = useState(line.conditions);
  const fetched = line.conditions.join("|");
  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the saved list when that changes.
  useEffect(() => setPicked(line.conditions), [fetched]);
  const author = info.actors.find(({ id }) => id === line.actorId);
  const conditions = info.conditions.map(({ key }) => key);
  const save = (changes: object, saved?: () => void) => {
    setProblem(null);
    edits.update.mutate(
      { itemId: line.id, changes },
      { onSuccess: () => saved?.(), onError: (error) => setProblem(error.message) },
    );
  };
  return (
    <li aria-label={`Line at ${formatStreamTime(line.seconds)}`} className="px-3 py-2 text-sm">
      <div className="flex items-baseline gap-2">
        <button
          type="button"
          title="Move the video here"
          onClick={() => onSeek(line.seconds)}
          className="w-14 shrink-0 text-left font-mono text-xs text-stone-600 underline"
        >
          {formatStreamTime(line.seconds)}
        </button>
        <p className="min-w-0 flex-1 break-words">
          <span className="font-semibold">{author?.name ?? "Someone"}</span>
          <span className="text-stone-600">: </span>
          {line.text}
          {line.removedAt !== null && (
            <span className="ml-2 text-xs text-stone-600">
              removed at {formatStreamTime(line.removedAt)}
            </span>
          )}
          {line.conditions.length > 0 && (
            <span className="ml-2 text-xs text-stone-600">only {line.conditions.join(", ")}</span>
          )}
          {length > 0 && line.seconds > length && (
            <span className="ml-2 text-xs text-rose-700">
              after the video ends at {formatStreamTime(Math.floor(length))}, so it would never show
            </span>
          )}
        </p>
        {info.canEdit && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => onOpen(!open)}
            className="shrink-0 text-xs underline"
          >
            {open ? "Close" : "Change"}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 space-y-2 rounded bg-stone-50 p-3">
          <div className="flex flex-wrap gap-3">
            <TimeField
              label="Said at"
              seconds={line.seconds}
              disabled={!info.canEdit}
              onSave={(seconds) => save({ seconds })}
              onProblem={setProblem}
            />
            <label className={LABEL}>
              Who says it
              <select
                value={line.actorId}
                onChange={(event) => save({ actorId: event.target.value })}
                className={INPUT}
              >
                {info.actors.map((actor) => (
                  <option key={actor.id} value={actor.id}>
                    {actor.name}
                  </option>
                ))}
              </select>
            </label>
            <TimeField
              label="A moderator removes it at"
              seconds={line.removedAt}
              optional
              disabled={!info.canEdit}
              onSave={(removedAt) => save({ removedAt })}
              onProblem={setProblem}
            />
          </div>
          <label className={LABEL}>
            What they say
            <input
              value={text ?? line.text}
              maxLength={MAX_TEXT}
              onChange={(event) => setText(event.target.value)}
              onBlur={() => {
                // What was typed stays until it's saved, so a save that fails doesn't lose it.
                const said = text?.trim();
                if (said && said !== line.text) {
                  save({ text: said }, () => setText(null));
                } else {
                  // Back to what's saved, so there's nothing left that didn't save.
                  setText(null);
                  setProblem(null);
                }
              }}
              className={INPUT}
            />
          </label>
          {conditions.length > 1 && (
            <fieldset className="text-xs">
              <legend className="font-medium text-stone-600">
                Only in these conditions (none is all)
              </legend>
              <div className="mt-1 flex flex-wrap gap-3">
                {conditions.map((key) => (
                  <SavedCheckbox
                    key={key}
                    checked={picked.includes(key)}
                    disabled={!info.canEdit}
                    className="flex items-center gap-1"
                    onChange={(on) => {
                      const next = on
                        ? [...picked.filter((item) => item !== key), key]
                        : picked.filter((item) => item !== key);
                      setPicked(next);
                      save({ conditions: next });
                    }}
                  >
                    {key}
                  </SavedCheckbox>
                ))}
              </div>
            </fieldset>
          )}
          {problem && (
            <p role="alert" className="text-sm text-rose-700">
              {problem}
            </p>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setProblem(null);
                edits.remove.mutate(line.id, { onError: (error) => setProblem(error.message) });
              }}
              className="btn btn-sm"
            >
              Delete this line
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/** The chat as it would stand at a moment, for one condition. */
function Playback({
  lines,
  actors,
  condition,
  secondsIn,
}: {
  lines: readonly Line[];
  actors: readonly Actor[];
  condition: string;
  secondsIn: number;
}) {
  const seen = chatAsSeen(lines, { condition, secondsIn }).slice(-SHOWN);
  const list = useRef<HTMLUListElement>(null);
  const newest = seen.at(-1)?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the newest line is what says to follow it.
  useEffect(() => {
    if (list.current) {
      list.current.scrollTop = list.current.scrollHeight;
    }
  }, [newest]);
  return (
    <ul
      ref={list}
      aria-label="Chat at this moment"
      className="h-72 overflow-y-auto rounded border border-stone-200 bg-white py-1 lg:h-full"
    >
      {seen.length === 0 && (
        <li className="px-3 py-2 text-sm text-stone-600">Nothing has been said yet.</li>
      )}
      {seen.map((line) => {
        const author = actors.find(({ id }) => id === line.actorId);
        return (
          <li key={line.id} className="px-3 py-1 text-sm leading-snug">
            <span className="font-semibold">{author?.name ?? "Someone"}</span>
            {author?.moderator && (
              <span className="ml-1 rounded bg-stone-800 px-1 text-[0.65rem] font-bold text-white uppercase">
                Mod
              </span>
            )}
            {author?.badge && (
              <span className="ml-1 rounded bg-stone-200 px-1 text-[0.65rem] font-semibold">
                {author.badge}
              </span>
            )}
            <span className="text-stone-600">: </span>
            {line.removed ? (
              <span className="text-stone-600 italic">message removed by a moderator</span>
            ) : (
              <span className="break-words">{line.text}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What the list of lines can ask of the video. */
interface StageHandle {
  seek: (seconds: number) => void;
}

/**
 * The video, the chat at its moment, and the box that adds a line there. The video's clock is
 * kept in here, so the list of every line beside it isn't drawn again as the video plays.
 */
function Stage({
  handle,
  postId,
  chat,
  info,
  edits,
}: {
  handle: RefObject<StageHandle | null>;
  postId: string;
  chat: DraftChat;
  info: DraftInfo;
  edits: DraftEdits;
}) {
  const { stream, lines } = chat;
  const video = useRef<HTMLVideoElement>(null);
  const [secondsIn, setSecondsIn] = useState(0);
  const [condition, setCondition] = useState<string | null>(null);
  const [actorId, setActorId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  handle.current = {
    seek: (seconds) => {
      setSecondsIn(seconds);
      if (video.current) {
        video.current.currentTime = seconds;
      }
    },
  };
  const conditions = info.conditions.map(({ key }) => key);
  const shownFor = condition ?? conditions[0] ?? "";
  const speaker = actorId ?? info.actors[0]?.id;
  // To a tenth of a second, which is as fine as the page shows.
  const at = Math.round(secondsIn * 10) / 10;
  const add = (event: FormEvent) => {
    event.preventDefault();
    const said = text.trim();
    if (!said || !speaker) {
      return;
    }
    setProblem(null);
    edits.create.mutate(
      {
        kind: "chat",
        fields: { streamId: postId, actorId: speaker, seconds: at, text: said, conditions: [] },
      },
      { onSuccess: () => setText(""), onError: (error) => setProblem(error.message) },
    );
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
          {stream.videoUrl ? (
            // biome-ignore lint/a11y/useMediaCaption: captions are added below when the video has them.
            <video
              ref={video}
              src={stream.videoUrl}
              controls
              playsInline
              onTimeUpdate={(event) => setSecondsIn(event.currentTarget.currentTime)}
              onSeeked={(event) => setSecondsIn(event.currentTarget.currentTime)}
              className="aspect-video w-full rounded bg-black"
            >
              {stream.captionsUrl && <track kind="captions" src={stream.captionsUrl} default />}
            </video>
          ) : (
            <div className="flex aspect-video items-center justify-center rounded bg-stone-100 p-4 text-center text-sm text-stone-600">
              This stream has no video yet. Add one on its post, then come back to time its chat.
            </div>
          )}
        </div>
        <section aria-label="Playback" className="flex min-h-0 flex-col gap-2 lg:max-h-[28rem]">
          <div className="flex items-center gap-2 text-sm">
            <h2 className="mr-auto font-semibold">
              Chat at {formatStreamTime(Math.floor(secondsIn))}
            </h2>
            {conditions.length > 1 && (
              <label className="flex items-center gap-1 text-xs text-stone-600">
                As seen in
                <select
                  value={shownFor}
                  onChange={(event) => setCondition(event.target.value)}
                  className={INPUT}
                >
                  {conditions.map((key) => (
                    <option key={key} value={key}>
                      {key}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <Playback lines={lines} actors={info.actors} condition={shownFor} secondsIn={secondsIn} />
        </section>
      </div>

      {info.canEdit && (
        <form onSubmit={add} className="card flex flex-wrap items-end gap-3 p-3">
          <label className={LABEL}>
            Who says it
            <select
              value={speaker ?? ""}
              onChange={(event) => setActorId(event.target.value)}
              className={INPUT}
            >
              {info.actors.map((actor) => (
                <option key={actor.id} value={actor.id}>
                  {actor.name}
                </option>
              ))}
            </select>
          </label>
          <label className={`${LABEL} min-w-48 flex-1`}>
            What they say
            <input
              value={text}
              maxLength={MAX_TEXT}
              onChange={(event) => setText(event.target.value)}
              className={INPUT}
            />
          </label>
          <button
            type="submit"
            disabled={!text.trim() || !speaker || edits.create.isPending}
            className="btn btn-primary"
          >
            Add a line at {formatStreamTime(at)}
          </button>
        </form>
      )}
      {info.actors.length === 0 && (
        <p className="text-sm text-amber-900">
          A line is said by someone in the cast, so add someone to the cast first.
        </p>
      )}
      {problem && (
        <p role="alert" className="text-sm text-rose-700">
          {problem}
        </p>
      )}
    </>
  );
}

/**
 * A stream's scripted chat (ADR 113): the video, the chat as a participant would have it at the
 * video's moment, and every line by time. Scrub to a moment and add a line there.
 */
export function ChatPage() {
  const { draftId, postId } = useParams({ from: "/drafts/$draftId/chat/$postId" });
  const info = useQuery({
    queryKey: ["draft", draftId, "info"],
    queryFn: () => get<DraftInfo>(`/admin/drafts/${draftId}`),
  });
  const chat = useQuery({
    queryKey: ["draft", draftId, "chat", postId],
    queryFn: () => get<DraftChat>(`/admin/drafts/${draftId}/chat/${postId}`),
  });
  const edits = useDraftEdits(draftId);
  useDraftPresence(draftId, null);
  const stage = useRef<StageHandle | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  if (chat.isError) {
    return (
      <div className="page page-narrow">
        <p role="alert">This post isn't a stream, so it has no chat.</p>
      </div>
    );
  }
  if (!info.data || !chat.data) {
    return null;
  }
  const data = info.data;
  const { stream, lines } = chat.data;

  return (
    <div className="page space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto space-y-2">
          <Crumbs>
            <DraftCrumbs draftId={draftId} />
          </Crumbs>
          <h1 className="text-2xl font-semibold">Chat for {stream.title}</h1>
        </div>
        {data.canEdit && <SaveStatus draftId={draftId} />}
      </div>
      <p className="text-sm text-stone-600">
        Lines the cast says beside {stream.authorName}'s stream, each at its moment. Move the video
        to a moment to see the chat as it would stand then, from the stream's start, and to add a
        line there. This plays what's written here. What beats do, such as answering a participant,
        a pin, or slow mode, isn't played.
      </p>

      <Stage handle={stage} postId={postId} chat={chat.data} info={data} edits={edits} />

      <section aria-label="Every line" className="space-y-2">
        <h2 className="font-semibold">{lines.length === 1 ? "1 line" : `${lines.length} lines`}</h2>
        {lines.length === 0 ? (
          <p className="rounded-lg bg-white p-6 text-center text-stone-600">
            No lines yet. A stream with no chat has an empty one.
          </p>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-lg bg-white">
            {lines.map((line) => (
              <LineRow
                key={line.id}
                line={line}
                length={stream.seconds}
                open={openId === line.id}
                onOpen={(open) => setOpenId(open ? line.id : null)}
                onSeek={(seconds) => stage.current?.seek(seconds)}
                info={data}
                edits={edits}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
