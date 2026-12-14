import {
  keepPreviousData,
  useIsMutating,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  formatStudyTime,
  MAX_ATTACHMENTS,
  MAX_PLACE_LENGTH,
  MAX_POLL_OPTION_LENGTH,
  MAX_POLL_OPTIONS,
  MIN_POLL_OPTIONS,
  type Poll,
  parseStudyTime,
  safeLink,
} from "@truman3/core";
import { FeedPostView, PlatformProvider, shortTime } from "@truman3/ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  type DraftChange,
  type DraftInfo,
  type DraftItemDetails,
  type DraftPreviewResponse,
  get,
  type Presence,
  post,
  send,
  upload,
  uploadWithProgress,
} from "../api.ts";
import { PostTimeline } from "../components/PostTimeline.tsx";
import { SavedCheckbox } from "../components/SavedCheckbox.tsx";
import { SheetUpload } from "../components/SheetUpload.tsx";
import { TimelineControls, useTimeline } from "../components/TimelineControls.tsx";

/**
 * A frame from a video, to show before it plays, taken in the browser so the server never has to
 * decode video. Null if this browser can't play the file.
 */
async function posterFrom(file: File): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    return await new Promise<Blob | null>((resolve) => {
      const give = (blob: Blob | null) => resolve(blob);
      const timer = setTimeout(() => give(null), 15_000);
      video.onerror = () => {
        clearTimeout(timer);
        give(null);
      };
      video.onloadedmetadata = () => {
        // A moment in, since the very first frame is often black.
        video.currentTime = Math.min(1, (video.duration || 0) / 4);
      };
      video.onseeked = () => {
        clearTimeout(timer);
        const width = Math.min(video.videoWidth, 1080);
        const height = Math.round((video.videoHeight * width) / (video.videoWidth || 1));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context || !width || !height) {
          give(null);
          return;
        }
        context.drawImage(video, 0, 0, width, height);
        canvas.toBlob(give, "image/jpeg", 0.85);
      };
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

const isVideo = (file: File) => file.type === "video/mp4" || /\.mp4$/i.test(file.name);

/** Marks an edit to a draft, so the page can tell when one is still on its way. */
const draftEditKey = (draftId: string) => ["draft-edit", draftId];

/** Everything that changes a draft goes through here, and then redraws what depends on it. */
export function useDraftEdits(
  draftId: string,
  /** On a live stream site, a video can be a stream: up to an hour and 1 GB (ADR 112). */
  { streams = false }: { streams?: boolean } = {},
) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ["draft", draftId] });
  const base = `/admin/drafts/${draftId}/items`;
  const mutationKey = draftEditKey(draftId);

  return {
    update: useMutation({
      mutationKey,
      mutationFn: ({ itemId, changes }: { itemId: string; changes: object }) =>
        send("PATCH", `${base}/${itemId}`, { changes }),
      onSettled: refresh,
    }),
    create: useMutation({
      mutationKey,
      mutationFn: (body: {
        kind:
          | "post"
          | "comment"
          | "actor"
          | "space"
          | "removal"
          | "label"
          | "reaction"
          | "flagAnswer"
          | "ban"
          | "reportAnswer"
          | "autoRule"
          | "appealAnswer"
          | "contextNote"
          | "story"
          | "previewItem"
          | "chat";
        fields: object;
      }) => send("POST", base, body),
      onSettled: refresh,
    }),
    move: useMutation({
      mutationKey,
      mutationFn: ({ itemId, timeMs }: { itemId: string; timeMs: number }) =>
        send("POST", `${base}/${itemId}/move`, { timeMs }),
      onSettled: refresh,
    }),
    remove: useMutation({
      mutationKey,
      mutationFn: (itemId: string) => send("DELETE", `${base}/${itemId}`),
      onSettled: refresh,
    }),
    /** A person's picture in the cast. */
    setActorPicture: useMutation({
      mutationKey,
      mutationFn: async ({
        itemId,
        file,
        field = "picture",
        condition,
      }: {
        itemId: string;
        file: File;
        /** Which of an item's images this is: its picture, or a space's banner. */
        field?: "picture" | "banner";
        /** Someone's picture in one condition, with the ones they have in others. */
        condition?: { key: string; others: Record<string, string> };
      }) => {
        const form = new FormData();
        form.append("image", file);
        const { picture } = await upload<{ picture: string }>(
          `/admin/drafts/${draftId}/images`,
          form,
        );
        return send("PATCH", `${base}/${itemId}`, {
          changes: condition
            ? { conditionPictures: { ...condition.others, [condition.key]: picture } }
            : { [field]: picture },
        });
      },
      onSettled: refresh,
    }),
    /** Puts a video on a post in place of its photos, with a poster taken from the video. */
    setVideo: useMutation({
      mutationKey,
      mutationFn: async ({
        itemId,
        file,
        onProgress,
      }: {
        itemId: string;
        file: File;
        onProgress: (fraction: number) => void;
      }) => {
        const { video } = await uploadWithProgress<{ video: object }>(
          `/admin/drafts/${draftId}/videos${streams ? "?stream=1" : ""}`,
          file,
          onProgress,
        );
        const frame = await posterFrom(file);
        let poster: string | undefined;
        if (frame) {
          const form = new FormData();
          form.append("image", frame, "poster.jpg");
          poster = (await upload<{ picture: string }>(`/admin/drafts/${draftId}/images`, form))
            .picture;
        }
        return send("PATCH", `${base}/${itemId}`, {
          changes: { video: { ...video, ...(poster ? { poster } : {}) }, pictures: [] },
        });
      },
      onSettled: refresh,
    }),
    setImage: useMutation({
      mutationKey,
      /** Replaces the first photo, or with `add`, goes after the ones there already. */
      mutationFn: async ({
        itemId,
        file,
        current,
        add,
      }: {
        itemId: string;
        file: File;
        current: string[];
        add: boolean;
      }) => {
        const form = new FormData();
        form.append("image", file);
        const { picture } = await upload<{ picture: string }>(
          `/admin/drafts/${draftId}/images`,
          form,
        );
        const pictures = add ? [...current, picture] : [picture, ...current.slice(1)];
        return send("PATCH", `${base}/${itemId}`, { changes: { pictures, video: null } });
      },
      onSettled: refresh,
    }),
  };
}

export type DraftEdits = ReturnType<typeof useDraftEdits>;

/**
 * Says whether edits have reached the server. Each one saves by itself, with no button, so nothing
 * else on the screen shows that. Text saves when someone clicks away from it, which is `editing`.
 */
export function SaveStatus({ draftId, editing = false }: { draftId: string; editing?: boolean }) {
  const mutationKey = draftEditKey(draftId);
  const saving = useIsMutating({ mutationKey }) > 0;
  const last = useMutationState({
    filters: { mutationKey },
    select: ({ state }) => state.status,
  }).at(-1);

  let text = "Changes save as you go";
  if (saving) {
    text = "Saving...";
  } else if (editing) {
    text = "Saves when you click away";
  } else if (last === "error") {
    text = "Your last change didn't save";
  } else if (last === "success") {
    text = "All changes saved";
  }

  return (
    <span
      role="status"
      data-testid="save-status"
      className={`text-xs ${last === "error" && !saving && !editing ? "text-rose-700" : "text-stone-600"}`}
    >
      {text}
    </span>
  );
}

const PRESENCE_EVERY_MS = 2_000;

/**
 * Keeps a draft in step with whoever else is working on it. It checks every couple of seconds, and
 * redraws when anything has changed. What someone is typing stays put, since that's held locally.
 */
export function useDraftPresence(
  draftId: string,
  editingItemId: string | null,
  editingSection: string | null = null,
) {
  const client = useQueryClient();
  const [others, setOthers] = useState<Presence["others"]>([]);
  const lastChange = useRef<number | null>(null);
  const editing = useRef(editingItemId);
  editing.current = editingItemId;
  const section = useRef(editingSection);
  section.current = editingSection;

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      try {
        const presence = await post<Presence>(`/admin/drafts/${draftId}/presence`, {
          itemId: editing.current,
          section: section.current,
        });
        if (cancelled) {
          return;
        }
        setOthers(presence.others);
        if (lastChange.current !== null && lastChange.current !== presence.latestChange) {
          client.invalidateQueries({ queryKey: ["draft", draftId] });
        }
        lastChange.current = presence.latestChange;
      } catch {
        // A missed check is fine. The next one catches up.
      }
    };

    check();
    const timer = setInterval(check, PRESENCE_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [draftId, client]);

  // Tell others right away when starting to edit, rather than at the next check.
  useEffect(() => {
    if (editingItemId) {
      post(`/admin/drafts/${draftId}/presence`, { itemId: editingItemId }).catch(() => {});
    }
  }, [draftId, editingItemId]);

  return others;
}

/** Recent changes, with who made them, and undo. */
export function RecentChanges({ draftId, canEdit }: { draftId: string; canEdit: boolean }) {
  const client = useQueryClient();
  const changes = useQuery({
    queryKey: ["draft", draftId, "changes"],
    queryFn: () => get<{ changes: DraftChange[] }>(`/admin/drafts/${draftId}/changes`),
  });
  const undo = useMutation({
    mutationFn: (changeId: string) => post(`/admin/drafts/${draftId}/changes/${changeId}/undo`),
    onSettled: () => client.invalidateQueries({ queryKey: ["draft", draftId] }),
  });

  const list = changes.data?.changes ?? [];

  return (
    <details className="mb-2 text-xs">
      <summary className="cursor-pointer select-none">
        Recent changes{list.length > 0 ? ` (${list.length})` : ""}
      </summary>
      {undo.error && (
        <p role="alert" className="mt-1 rounded bg-rose-100 p-2 text-rose-900">
          {undo.error.message}
        </p>
      )}
      {list.length === 0 && <p className="mt-1 text-stone-600">Nothing yet.</p>}
      <ul className="mt-1 max-h-48 divide-y divide-stone-200 overflow-y-auto">
        {list.map((change) => (
          <li key={change.changeId} className="flex items-center gap-2 py-1">
            <span className="min-w-0 flex-1 truncate">
              <strong>{change.mine ? "You" : change.who}</strong> {change.summary}
            </span>
            <span className="text-stone-600">{shortTime(change.at)}</span>
            {canEdit && change.canUndo && (
              <button
                type="button"
                disabled={undo.isPending}
                onClick={() => undo.mutate(change.changeId)}
                className="underline"
              >
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Text you click to change, where it appears. It saves when you click away. */
function EditableText({
  value,
  label,
  required,
  onSave,
  onEditing,
}: {
  value: string;
  label: string;
  required: boolean;
  onSave: (text: string) => void;
  /** Says when someone starts and stops, so others can see. */
  onEditing: (editing: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (editing) {
      box.current?.focus();
    } else {
      setDraft(value);
    }
  }, [editing, value]);

  if (!editing) {
    return (
      <button
        type="button"
        aria-label={`${label}: ${value || "empty"}`}
        onClick={() => {
          setEditing(true);
          onEditing(true);
        }}
        className="block w-full cursor-text rounded text-left break-words whitespace-pre-wrap hover:bg-amber-50 hover:outline hover:outline-amber-300"
      >
        {value || <span className="text-stone-500">Click to write something</span>}
      </button>
    );
  }

  const finish = () => {
    const text = draft.trim();
    if (text !== value && (text || !required)) {
      onSave(text);
    }
    setEditing(false);
    onEditing(false);
  };

  return (
    <textarea
      ref={box}
      aria-label={label}
      value={draft}
      rows={Math.max(2, draft.split("\n").length)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setDraft(value);
          setEditing(false);
          onEditing(false);
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.currentTarget.blur();
        }
      }}
      className="block w-full rounded border border-amber-400 px-1 outline-none"
    />
  );
}

/**
 * Where a post's image goes. Drop a photo on it, or choose one. There are no filenames, so a post
 * can't end up pointing at a picture that isn't there.
 */
function ImageDrop({
  itemId,
  image,
  pictures,
  hasVideo,
  several,
  edits,
}: {
  itemId: string;
  image: React.ReactNode;
  pictures: string[];
  /** Whether the post has a video, in place of photos (ADR 94). */
  hasVideo: boolean;
  /** Whether this platform lets a post have several photos. */
  several: boolean;
  edits: DraftEdits;
}) {
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const adding = useRef(false);

  const [progress, setProgress] = useState<number | null>(null);
  const addPhoto = (file: File | undefined, add = adding.current) => {
    if (!file) {
      return;
    }
    setProblem(null);
    if (isVideo(file)) {
      setProgress(0);
      edits.setVideo.mutate(
        { itemId, file, onProgress: setProgress },
        {
          onError: (error) => setProblem(error.message),
          onSettled: () => setProgress(null),
        },
      );
      return;
    }
    edits.setImage.mutate(
      { itemId, file, current: pictures, add },
      { onError: (error) => setProblem(error.message) },
    );
  };
  const choose = (add: boolean) => {
    adding.current = add;
    input.current?.click();
  };

  const saving =
    (edits.setImage.isPending && edits.setImage.variables?.itemId === itemId) ||
    (edits.setVideo.isPending && edits.setVideo.variables?.itemId === itemId);
  const what = hasVideo ? "video" : "photo";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dropping is an extra; the buttons do the same
    <div
      data-testid="image-drop"
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        addPhoto(event.dataTransfer.files[0], several && pictures.length > 0);
      }}
      className={`group relative ${over ? "outline-4 -outline-offset-4 outline-amber-400" : ""}`}
    >
      {image ?? (
        <div className="m-3 mb-0 flex flex-col items-center gap-1 rounded border-2 border-dashed border-stone-300 p-5 text-sm text-stone-600">
          <span>
            {progress !== null
              ? progress < 1
                ? `Uploading the video... ${Math.round(progress * 100)}%`
                : "Checking the video..."
              : saving
                ? "Adding the photo..."
                : "Drop a photo or a video here"}
          </span>
          {progress !== null && (
            <progress value={progress} max={1} aria-label="Video uploaded" className="w-40" />
          )}
          <button type="button" onClick={() => choose(false)} className="underline">
            or choose one
          </button>
        </div>
      )}
      {image && (
        <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
          {several && !hasVideo && pictures.length < MAX_ATTACHMENTS && (
            <button
              type="button"
              onClick={() => choose(true)}
              className="rounded bg-white/90 px-2 py-1 text-xs shadow"
            >
              Add another photo
            </button>
          )}
          <button
            type="button"
            onClick={() => choose(false)}
            className="rounded bg-white/90 px-2 py-1 text-xs shadow"
          >
            {saving
              ? progress !== null && progress < 1
                ? `Uploading... ${Math.round(progress * 100)}%`
                : "Replacing..."
              : `Replace ${what}`}
          </button>
          <button
            type="button"
            onClick={() =>
              edits.update.mutate({
                itemId,
                changes: hasVideo ? { video: null } : { pictures: pictures.slice(1) },
              })
            }
            className="rounded bg-white/90 px-2 py-1 text-xs shadow"
          >
            Remove {what}
          </button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        aria-label="Choose a photo or video"
        accept="image/jpeg,image/png,image/gif,image/webp,video/mp4"
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          addPhoto(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {problem && (
        <p role="alert" className="mx-3 mt-2 text-sm text-rose-800">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Who wrote it, when it appears, and who sees it, under each post and comment. */
function ItemDetails({
  itemId,
  details,
  info,
  kind,
  edits,
}: {
  itemId: string;
  details: DraftItemDetails;
  info: DraftInfo;
  kind: "post" | "comment";
  edits: DraftEdits;
}) {
  const [time, setTime] = useState(formatStudyTime(details.timeMs));
  const [timeProblem, setTimeProblem] = useState(false);
  // Shown right away, rather than waiting for the save to come back and flipping in the meantime.
  const [actorId, setActorId] = useState(details.actorId);
  const [conditions, setConditions] = useState(details.conditions);

  useEffect(() => {
    setActorId(details.actorId);
    setConditions(details.conditions);
  }, [details.actorId, details.conditions]);

  useEffect(() => {
    setTime(formatStudyTime(details.timeMs));
    setTimeProblem(false);
  }, [details.timeMs]);

  const change = (changes: object) => edits.update.mutate({ itemId, changes });

  const saveTime = () => {
    const parsed = parseStudyTime(time);
    if (parsed === null) {
      setTimeProblem(true);
    } else if (parsed !== details.timeMs) {
      // A post takes its comments with it, the same as dragging it on the timeline.
      if (kind === "post") {
        edits.move.mutate({ itemId, timeMs: parsed });
      } else {
        change({ timeMs: parsed });
      }
    }
  };

  const toggleCondition = (key: string, on: boolean) => {
    const next = on ? [...conditions, key] : conditions.filter((item) => item !== key);
    setConditions(next);
    change({ conditions: next });
  };

  const field = "rounded border border-stone-300 bg-white px-1.5 py-0.5";

  return (
    <details className="mt-1 text-xs text-stone-600">
      <summary className="cursor-pointer select-none">Details</summary>
      <div className="mt-2 space-y-2 rounded bg-stone-50 p-2">
        <label className="flex items-center gap-2">
          Written by
          <select
            value={actorId}
            onChange={(event) => {
              setActorId(event.target.value);
              change({ actorId: event.target.value });
            }}
            className={`${field} min-w-0 flex-1`}
          >
            {info.actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          Appears at
          <input
            value={time}
            onChange={(event) => {
              setTime(event.target.value);
              setTimeProblem(false);
            }}
            onBlur={saveTime}
            className={`${field} w-20`}
          />
          <span className={timeProblem ? "text-rose-700" : ""}>
            {timeProblem ? "Use hours:minutes, like 2:05" : "hours:minutes from when they start"}
          </span>
        </label>
        <label className="flex items-center gap-2">
          Likes
          <input
            type="number"
            min={0}
            defaultValue={details.likes}
            onBlur={(event) => {
              const likes = Number(event.target.value);
              if (Number.isInteger(likes) && likes >= 0 && likes !== details.likes) {
                change({ likes });
              }
            }}
            className={`${field} w-20`}
          />
        </label>
        {kind === "post" && info.conditions.some(({ features }) => features.spaces) && (
          <label className="flex items-center gap-2">
            Space
            <select
              value={details.spaceId ?? ""}
              // Flair comes from a space's list, so it doesn't follow a post to a different one.
              onChange={(event) =>
                change({
                  spaceId: event.target.value || null,
                  ...(details.flair ? { flair: null } : {}),
                })
              }
              className={field}
            >
              <option value="">None</option>
              {info.spaces.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "post" && (
          <PostExtras itemId={itemId} details={details} info={info} change={change} field={field} />
        )}
        {info.conditions.some(({ features }) => features.votes) &&
          (["ups", "downs"] as const).map((key) => (
            <label key={key} className="flex items-center gap-2">
              {key === "ups" ? "Up votes" : "Down votes"}
              <input
                type="number"
                min={0}
                defaultValue={details[key]}
                onBlur={(event) => {
                  const count = Number(event.target.value);
                  if (Number.isInteger(count) && count >= 0 && count !== details[key]) {
                    change({ [key]: count });
                  }
                }}
                className={`${field} w-20`}
              />
            </label>
          ))}
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="float-left mr-2">Shown in</legend>
          {info.conditions.map(({ key }) => (
            <label key={key} className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={conditions.includes(key)}
                onChange={(event) => toggleCondition(key, event.target.checked)}
              />
              {key}
            </label>
          ))}
          <span>{conditions.length === 0 ? "(none ticked means all)" : ""}</span>
        </fieldset>
        <button
          type="button"
          onClick={() => edits.remove.mutate(itemId)}
          className="text-rose-700 underline"
        >
          Delete this {kind}
        </button>
      </div>
    </details>
  );
}

/**
 * What makes a post a stream on a live stream site (ADR 112): which of a participant's visits
 * it's on, how far in it is when they arrive, how many it says are watching, and its category.
 */
function StreamFields({
  postId,
  chatLines,
  stream,
  hasVideo,
  change,
}: {
  postId: string;
  chatLines: number;
  stream: DraftItemDetails["stream"];
  hasVideo: boolean;
  change: (changes: { stream: DraftItemDetails["stream"] }) => void;
}) {
  const field = "rounded border border-stone-300 px-2 py-1";
  const set = (changes: Partial<NonNullable<DraftItemDetails["stream"]>>) =>
    change({ stream: { visit: 1, minutesIn: 0, viewersFrom: 0, ...stream, ...changes } });
  const number = (text: string) => (text.trim() === "" ? undefined : Number(text));
  const { draftId } = useParams({ from: "/drafts/$draftId" });
  return (
    <fieldset className="space-y-2 rounded border border-stone-200 p-3">
      <legend className="px-1 text-sm font-medium">Stream</legend>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={stream !== null}
          onChange={(event) =>
            change({
              stream: event.target.checked ? { visit: 1, minutesIn: 0, viewersFrom: 0 } : null,
            })
          }
        />
        This video is a live stream
      </label>
      {stream && !hasVideo && (
        <p className="text-sm text-amber-800">
          Add its video above. A stream can be up to an hour.
        </p>
      )}
      {stream && (
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1">
            On which visit
            <input
              type="number"
              min={1}
              step={1}
              aria-label="On which visit"
              defaultValue={stream.visit}
              onBlur={(event) =>
                set({ visit: Math.max(1, Math.round(number(event.target.value) ?? 1)) })
              }
              className={`${field} w-24`}
            />
          </label>
          <label className="flex flex-col gap-1">
            Minutes in when they arrive
            <input
              type="number"
              min={-60}
              max={60}
              step="any"
              aria-label="Minutes in when they arrive"
              defaultValue={stream.minutesIn}
              onBlur={(event) => set({ minutesIn: number(event.target.value) ?? 0 })}
              className={`${field} w-24`}
            />
          </label>
          <label className="flex flex-col gap-1">
            Viewers at the start
            <input
              type="number"
              min={0}
              step={1}
              aria-label="Viewers at the start"
              defaultValue={stream.viewersFrom}
              onBlur={(event) =>
                set({ viewersFrom: Math.max(0, Math.round(number(event.target.value) ?? 0)) })
              }
              className={`${field} w-28`}
            />
          </label>
          <label className="flex flex-col gap-1">
            Viewers at the end
            <input
              type="number"
              min={0}
              step={1}
              aria-label="Viewers at the end"
              defaultValue={stream.viewersTo ?? ""}
              placeholder="The same"
              onBlur={(event) => {
                const viewersTo = number(event.target.value);
                const { viewersTo: _old, ...rest } = stream;
                change({
                  stream:
                    viewersTo === undefined
                      ? rest
                      : { ...rest, viewersTo: Math.max(0, Math.round(viewersTo)) },
                });
              }}
              className={`${field} w-28`}
            />
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1">
            Category
            <input
              aria-label="Category"
              defaultValue={stream.category ?? ""}
              maxLength={60}
              placeholder="Such as Just chatting"
              onBlur={(event) => {
                const category = event.target.value.trim();
                const { category: _old, ...rest } = stream;
                change({ stream: category ? { ...rest, category } : rest });
              }}
              className={field}
            />
          </label>
        </div>
      )}
      <p className="text-sm text-stone-600">
        A negative number of minutes means it starts that long after they arrive. A stream runs on
        the real clock from there, and is over when its video ends.
      </p>
      {stream && (
        <p className="text-sm">
          <Link
            to="/drafts/$draftId/chat/$postId"
            params={{ draftId, postId }}
            className="underline"
          >
            {chatLines === 0 ? "Write its chat" : "Edit its chat"}
          </Link>{" "}
          <span className="text-stone-600">
            ({chatLines === 1 ? "1 line" : `${chatLines} lines`})
          </span>
        </p>
      )}
    </fieldset>
  );
}

/**
 * A video's captions (ADR 101): a WebVTT file, which participants can turn on and off. It's checked
 * as it's stored, and anything else is refused with the reason.
 */
function CaptionsField({
  video,
  change,
}: {
  video: NonNullable<DraftItemDetails["video"]>;
  change: (changes: object) => void;
}) {
  const { draftId } = useParams({ strict: false }) as { draftId: string };
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/drafts/${draftId}/captions`, {
        method: "POST",
        headers: { "content-type": "text/vtt" },
        body: file,
      });
      const body = (await response.json()) as { captions?: string; error?: string };
      if (!response.ok || !body.captions) {
        setProblem(body.error ?? "That didn't work. Try again.");
        return;
      }
      change({ video: { ...video, captions: body.captions } });
    } catch {
      setProblem("That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>Captions</span>
      <label className="cursor-pointer underline">
        {busy ? "Adding..." : video.captions ? "Replace captions" : "Add captions (.vtt)"}
        <input
          type="file"
          accept=".vtt,text/vtt"
          aria-label={video.captions ? "Replace captions" : "Add captions"}
          className="sr-only"
          onChange={(event) => {
            add(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </label>
      {video.captions && (
        <button
          type="button"
          className="underline"
          onClick={() => {
            const { captions: _, ...rest } = video;
            change({ video: rest });
          }}
        >
          Remove captions
        </button>
      )}
      {problem && (
        <span role="alert" className="w-full text-rose-800">
          {problem}
        </span>
      )}
    </div>
  );
}

/** What features add to a post, for the ones on in at least one condition. */
function PostExtras({
  itemId,
  details,
  info,
  change,
  field,
}: {
  itemId: string;
  details: DraftItemDetails;
  info: DraftInfo;
  change: (changes: object) => void;
  field: string;
}) {
  const on = (feature: keyof DraftInfo["conditions"][number]["features"]) =>
    info.conditions.some(({ features }) => features[feature]);
  const [link, setLink] = useState(details.link ?? "");
  const [linkProblem, setLinkProblem] = useState(false);
  useEffect(() => {
    setLink(details.link ?? "");
    setLinkProblem(false);
  }, [details.link]);

  const saveLink = () => {
    const text = link.trim();
    const good = text ? safeLink(text) : null;
    setLinkProblem(text.length > 0 && good === null);
    if (good !== details.link && (good !== null || text.length === 0)) {
      change({ link: good });
    }
  };
  const toggled = (list: string[], item: string, active: boolean) =>
    active ? [...list.filter((other) => other !== item), item] : list.filter((o) => o !== item);
  const row = "flex items-center gap-1";
  const flairList = info.spaces.find(({ id }) => id === details.spaceId)?.postFlair ?? [];
  // A crosspost points at the first post, and a post something else points at can't become one.
  const crosspostChoices = info.posts.filter(
    ({ id, crosspostOfId }) => id !== itemId && !crosspostOfId,
  );
  const isCrossposted = info.posts.some(({ crosspostOfId }) => crosspostOfId === itemId);

  return (
    <>
      {on("links") && (
        <div>
          <label className="flex items-center gap-2">
            Link
            <input
              type="url"
              value={link}
              placeholder="https://"
              onChange={(event) => {
                setLink(event.target.value);
                setLinkProblem(false);
              }}
              onBlur={saveLink}
              className={`${field} min-w-0 flex-1`}
            />
          </label>
          {linkProblem && <p className="text-rose-700">Use a full http or https address</p>}
        </div>
      )}
      {on("polls") && <PollEditor poll={details.poll} change={change} field={field} />}
      {on("flair") && details.spaceId && flairList.length > 0 && (
        <label className="flex items-center gap-2">
          Flair
          <select
            value={details.flair ?? ""}
            onChange={(event) => change({ flair: event.target.value || null })}
            className={field}
          >
            <option value="">None</option>
            {flairList.map(({ text }) => (
              <option key={text} value={text}>
                {text}
              </option>
            ))}
          </select>
        </label>
      )}
      {on("crossposting") && !isCrossposted && (
        <label className="flex items-center gap-2">
          Crosspost of
          <select
            value={details.crosspostOfId ?? ""}
            onChange={(event) => change({ crosspostOfId: event.target.value || null })}
            className={`${field} min-w-0 flex-1`}
          >
            <option value="">Nothing, it's an ordinary post</option>
            {crosspostChoices.map(({ id, title, body, authorName }) => (
              <option key={id} value={id}>
                {authorName}: {(title || body || "A post").slice(0, 60)}
              </option>
            ))}
          </select>
        </label>
      )}
      {on("reposts") && !details.quoteOfId && (
        <label className="flex items-center gap-2">
          Repost of
          <select
            value={details.repostOfId ?? ""}
            onChange={(event) => change({ repostOfId: event.target.value || null })}
            className={`${field} min-w-0 flex-1`}
          >
            <option value="">Nothing, it's an ordinary post</option>
            {info.posts
              .filter(({ id }) => id !== itemId)
              .map(({ id, title, body, authorName }) => (
                <option key={id} value={id}>
                  {authorName}: {(title || body || "A repost").slice(0, 60)}
                </option>
              ))}
          </select>
        </label>
      )}
      {on("quotes") && !details.repostOfId && (
        <label className="flex items-center gap-2">
          Quote of
          <select
            value={details.quoteOfId ?? ""}
            onChange={(event) => change({ quoteOfId: event.target.value || null })}
            className={`${field} min-w-0 flex-1`}
          >
            <option value="">Nothing, it's an ordinary post</option>
            {info.posts
              .filter(({ id }) => id !== itemId)
              .map(({ id, title, body, authorName }) => (
                <option key={id} value={id}>
                  {authorName}: {(title || body || "A repost").slice(0, 60)}
                </option>
              ))}
          </select>
        </label>
      )}
      {(on("reposts") || on("quotes")) && !details.repostOfId && (
        <div className="flex flex-wrap gap-3">
          {on("reposts") && (
            <label className="flex items-center gap-2">
              Reposts it starts with
              <input
                type="number"
                min="0"
                aria-label="Reposts it starts with"
                defaultValue={details.reposts}
                onBlur={(event) => change({ reposts: Number(event.target.value) || 0 })}
                className={`${field} w-20`}
              />
            </label>
          )}
          {on("quotes") && (
            <label className="flex items-center gap-2">
              Quotes it starts with
              <input
                type="number"
                min="0"
                aria-label="Quotes it starts with"
                defaultValue={details.quotes}
                onBlur={(event) => change({ quotes: Number(event.target.value) || 0 })}
                className={`${field} w-20`}
              />
            </label>
          )}
        </div>
      )}
      {on("ads") && (
        <label className="flex items-center gap-2">
          Ad label
          <input
            aria-label="Ad label"
            defaultValue={details.ad ?? ""}
            maxLength={40}
            placeholder="Empty means it's not an ad"
            onBlur={(event) => {
              const label = event.target.value.trim() || null;
              // Without a label it's not an ad, and an ad's own text goes with it.
              change(label === null ? { ad: null, adWhy: null } : { ad: label });
            }}
            className={`${field} min-w-0 flex-1`}
          />
        </label>
      )}
      {on("ads") && details.ad && (
        <label className="flex flex-col gap-1">
          Why this ad
          <textarea
            aria-label="Why this ad"
            key={details.adWhy ?? ""}
            defaultValue={details.adWhy ?? ""}
            maxLength={500}
            rows={2}
            placeholder="Empty means the Why am I seeing this ad? page says it"
            onBlur={(event) => change({ adWhy: event.target.value.trim() || null })}
            className={`${field} min-w-0`}
          />
        </label>
      )}
      {details.video && <CaptionsField video={details.video} change={change} />}
      {details.hasVideo && info.conditions.some(({ layout }) => layout === "video") && (
        <label className="flex items-center gap-2">
          Pre-roll ad
          <select
            value={details.preroll ?? ""}
            onChange={(event) => change({ preroll: event.target.value || null })}
            className={field}
          >
            <option value="">As the study says</option>
            <option value="always">Always one before this video</option>
            <option value="never">Never one before this video</option>
          </select>
        </label>
      )}
      {info.conditions.some(({ layout }) => layout === "live") && (
        <StreamFields
          postId={itemId}
          chatLines={details.chatLines}
          stream={details.stream}
          hasVideo={details.hasVideo}
          change={change}
        />
      )}
      {on("likes") && (
        <label className="flex items-center gap-2">
          Liked by
          <select
            value={details.likedById ?? ""}
            onChange={(event) => change({ likedById: event.target.value || null })}
            className={`${field} min-w-0 flex-1`}
          >
            <option value="">Nobody named</option>
            {info.actors.map((actor) => (
              <option key={actor.id} value={actor.id}>
                {actor.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {on("places") && (
        <label className="flex items-center gap-2">
          Place
          <input
            aria-label="Place"
            defaultValue={details.place ?? ""}
            maxLength={MAX_PLACE_LENGTH}
            placeholder="Where it says it was, such as Ithaca, New York"
            onBlur={(event) => change({ place: event.target.value.trim() || null })}
            className={`${field} min-w-0 flex-1`}
          />
        </label>
      )}
      {on("photoTags") && (
        <details>
          <summary className="cursor-pointer">
            People tagged ({details.taggedIds.length + (details.tagsParticipant ? 1 : 0)})
          </summary>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            <SavedCheckbox
              checked={details.tagsParticipant}
              disabled={false}
              className={row}
              onChange={(active) => change({ tagsParticipant: active })}
            >
              The participant, who's told they were tagged
            </SavedCheckbox>
            {info.actors.map((actor) => (
              <SavedCheckbox
                key={actor.id}
                checked={details.taggedIds.includes(actor.id)}
                disabled={false}
                className={row}
                onChange={(active) =>
                  change({ taggedIds: toggled(details.taggedIds, actor.id, active) })
                }
              >
                {actor.name}
              </SavedCheckbox>
            ))}
          </div>
        </details>
      )}
      {on("viewCounts") && (
        <label className="flex items-center gap-2">
          Views it says it has
          <input
            type="number"
            min="0"
            defaultValue={details.views}
            onBlur={(event) => change({ views: Number(event.target.value) || 0 })}
            className={`${field} w-24`}
          />
        </label>
      )}
      {on("pinning") && (
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="float-left mr-2">Keep on top of</legend>
          <SavedCheckbox
            checked={details.pinnedOn.includes("home")}
            disabled={false}
            className={row}
            onChange={(active) => change({ pinnedOn: toggled(details.pinnedOn, "home", active) })}
          >
            The home feed
          </SavedCheckbox>
          <SavedCheckbox
            checked={details.pinnedOn.includes("space")}
            disabled={false}
            className={row}
            onChange={(active) => change({ pinnedOn: toggled(details.pinnedOn, "space", active) })}
          >
            Its community's page
          </SavedCheckbox>
        </fieldset>
      )}
      {on("locking") && (
        <SavedCheckbox
          checked={details.locked}
          disabled={false}
          className={row}
          onChange={(locked) => change({ locked })}
        >
          Locked, so nobody can comment
        </SavedCheckbox>
      )}
      {on("spoilers") && (
        <SavedCheckbox
          checked={details.tags.includes("spoiler")}
          disabled={false}
          className={row}
          onChange={(active) => change({ tags: toggled(details.tags, "spoiler", active) })}
        >
          Spoiler, covered until clicked
        </SavedCheckbox>
      )}
      {on("adultTags") && (
        <div>
          <SavedCheckbox
            checked={details.tags.includes("adult")}
            disabled={false}
            className={row}
            onChange={(active) => change({ tags: toggled(details.tags, "adult", active) })}
          >
            Adult content, covered until clicked
          </SavedCheckbox>
          <p className="text-stone-600">There's no age check, so talk to your IRB first.</p>
        </div>
      )}
    </>
  );
}

/** A post's poll: its options, the votes each starts with, and when results show. */
function PollEditor({
  poll,
  change,
  field,
}: {
  poll: Poll | null;
  change: (changes: object) => void;
  field: string;
}) {
  if (!poll) {
    return (
      <button
        type="button"
        className="self-start text-left underline"
        onClick={() =>
          change({
            poll: {
              options: [
                { text: "Option 1", votes: 0 },
                { text: "Option 2", votes: 0 },
              ],
              resultsFirst: false,
            },
          })
        }
      >
        Add a poll
      </button>
    );
  }
  const saveOption = (index: number, next: Partial<Poll["options"][number]>) =>
    change({
      poll: {
        ...poll,
        options: poll.options.map((option, at) => (at === index ? { ...option, ...next } : option)),
      },
    });
  return (
    <fieldset className="space-y-1 rounded border border-stone-200 p-2">
      <legend className="px-1">Poll</legend>
      {poll.options.map((option, index) => (
        // An option is known by its place, and retyping shouldn't lose focus.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <div key={index} className="flex flex-wrap items-center gap-2">
          <input
            aria-label={`Poll option ${index + 1}`}
            defaultValue={option.text}
            maxLength={MAX_POLL_OPTION_LENGTH}
            onBlur={(event) => {
              const text = event.target.value.trim();
              if (text && text !== option.text) {
                saveOption(index, { text });
              } else if (!text) {
                event.target.value = option.text;
              }
            }}
            className={`${field} min-w-0 flex-1`}
          />
          <label className="flex items-center gap-1">
            Starts with
            <input
              aria-label={`Starting votes for option ${index + 1}`}
              type="number"
              min={0}
              defaultValue={option.votes}
              onBlur={(event) => {
                const votes = Number(event.target.value);
                if (Number.isInteger(votes) && votes >= 0 && votes !== option.votes) {
                  saveOption(index, { votes });
                }
              }}
              className={`${field} w-20`}
            />
          </label>
          {poll.options.length > MIN_POLL_OPTIONS && (
            <button
              type="button"
              className="underline"
              aria-label={`Remove option ${index + 1}`}
              onClick={() =>
                change({
                  poll: { ...poll, options: poll.options.filter((_, at) => at !== index) },
                })
              }
            >
              Remove
            </button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        {poll.options.length < MAX_POLL_OPTIONS && (
          <button
            type="button"
            className="underline"
            onClick={() =>
              change({
                poll: {
                  ...poll,
                  options: [
                    ...poll.options,
                    { text: `Option ${poll.options.length + 1}`, votes: 0 },
                  ],
                },
              })
            }
          >
            Add an option
          </button>
        )}
        <SavedCheckbox
          checked={poll.resultsFirst}
          disabled={false}
          className="flex items-center gap-1"
          onChange={(resultsFirst) => change({ poll: { ...poll, resultsFirst } })}
        >
          Show results before someone votes
        </SavedCheckbox>
        <button type="button" className="underline" onClick={() => change({ poll: null })}>
          Remove the poll
        </button>
      </div>
    </fieldset>
  );
}

function AddComment({
  postId,
  replyToId,
  info,
  elapsedMs,
  postTimeMs,
  edits,
}: {
  postId: string;
  /** Makes this a reply to that comment. */
  replyToId?: string;
  info: DraftInfo;
  elapsedMs: number;
  postTimeMs: number;
  edits: DraftEdits;
}) {
  const [body, setBody] = useState("");
  const [actorId, setActorId] = useState(info.actors[0]?.id ?? "");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (body.trim()) {
      edits.create.mutate({
        kind: "comment",
        fields: {
          body: body.trim(),
          actorId,
          postId,
          ...(replyToId ? { replyToId } : {}),
          timeMs: Math.max(elapsedMs, postTimeMs),
          conditions: [],
        },
      });
      setBody("");
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2 text-sm">
      <select
        aria-label={replyToId ? "Reply written by" : "Comment written by"}
        value={actorId}
        onChange={(event) => setActorId(event.target.value)}
        className="max-w-32 rounded border border-stone-300 bg-white px-1"
      >
        {info.actors.map((actor) => (
          <option key={actor.id} value={actor.id}>
            {actor.name}
          </option>
        ))}
      </select>
      <input
        aria-label={replyToId ? "Add a reply" : "Add a comment"}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder={replyToId ? "Add a reply..." : "Add a comment..."}
        className="min-w-0 flex-1 rounded border border-stone-300 px-2 py-1"
      />
      <button type="submit" disabled={!body.trim()} className="btn btn-primary">
        Add
      </button>
    </form>
  );
}

const SCROLL_CORRECTIONS_MS = [250, 700, 1500];

/**
 * What to do first in a study with no posts yet, in order, so an empty feed isn't a dead end. It
 * names the pages in the menu, rather than linking to them again.
 */
function FirstSteps({ info }: { info: DraftInfo }) {
  return (
    <div className="space-y-3 rounded-lg bg-white p-5 text-sm" data-testid="first-steps">
      <p className="font-semibold">To get this study started</p>
      <ol className="list-decimal space-y-2 pl-5">
        <li className={info.actors.length > 0 ? "text-stone-600 line-through" : ""}>
          Add people on the <strong>Cast</strong> page. They write the posts participants see.
        </li>
        <li>
          Write posts here with <strong>New post here</strong>, or have a model write them on the{" "}
          <strong>Written posts</strong> page.
        </li>
        <li>
          Replace the consent text, and set up the study's steps, in <strong>Settings</strong>.
        </li>
      </ol>
    </div>
  );
}

/** The feed in one condition, where anything can be clicked and changed. */
function EditableFeed({
  draftId,
  info,
  condition,
  elapsedMs,
  edits,
  highlightId,
  others,
  onEditingItem,
}: {
  draftId: string;
  info: DraftInfo;
  condition: string;
  elapsedMs: number;
  edits: DraftEdits;
  /** A post chosen on the timeline, to bring into view. */
  highlightId?: string | null;
  /** Who else is here, to show on what they're editing. */
  others: Presence["others"];
  onEditingItem: (itemId: string | null) => void;
}) {
  const feed = useQuery({
    queryKey: ["draft", draftId, "feed", condition, elapsedMs],
    queryFn: () =>
      get<DraftPreviewResponse>(
        `/admin/drafts/${draftId}/preview?condition=${encodeURIComponent(condition)}&elapsedMs=${elapsedMs}`,
      ),
    placeholderData: keepPreviousData,
  });

  const shownIds = feed.data?.posts.map(({ id }) => id).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again once the post has loaded
  useEffect(() => {
    if (!highlightId) {
      return;
    }
    const bringIntoView = () =>
      document.querySelector(`[data-post="${highlightId}"]`)?.scrollIntoView({ block: "center" });

    // Photos above it load as the page moves, which pushes it down, so this corrects for them.
    bringIntoView();
    const timers = SCROLL_CORRECTIONS_MS.map((delay) => setTimeout(bringIntoView, delay));
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    };
  }, [highlightId, shownIds]);

  const items = feed.data?.items ?? {};
  const kinds = new Map<string, "post" | "comment">();
  for (const shown of feed.data?.posts ?? []) {
    kinds.set(shown.id, "post");
    for (const comment of shown.comments) {
      kinds.set(comment.id, "comment");
    }
  }

  const note = (contentId: string) => {
    const details = items[contentId];
    if (!details) {
      return null;
    }
    const editors = others.filter(({ itemId }) => itemId === contentId);
    return (
      <div>
        {editors.length > 0 && (
          <p className="mt-1 mr-1 inline-block rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-900">
            {editors.map(({ name }) => name).join(", ")} editing this
          </p>
        )}
        {details.conditions.length > 0 && (
          <p className="mt-1 inline-block rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
            Only in {details.conditions.join(", ")}
          </p>
        )}
        {info.removals
          .filter(
            (removal) =>
              removal.targetId === contentId &&
              (removal.conditions.length === 0 || removal.conditions.includes(condition)),
          )
          .map((removal) => (
            <p
              key={removal.id}
              className="mt-1 ml-1 inline-block rounded bg-rose-100 px-2 py-0.5 text-xs text-rose-900"
            >
              A moderator removes this at {formatStudyTime(removal.timeMs)}
            </p>
          ))}
        {info.canEdit && (
          <ItemDetails
            itemId={contentId}
            details={details}
            info={info}
            kind={kinds.get(contentId) ?? "post"}
            edits={edits}
          />
        )}
      </div>
    );
  };

  const addPost = () =>
    edits.create.mutate({
      kind: "post",
      fields: { body: "", actorId: info.actors[0]?.id, timeMs: elapsedMs, conditions: [] },
    });

  return (
    <section
      aria-label={`Feed in ${condition}`}
      className="w-full max-w-md min-w-0 flex-1 space-y-3"
    >
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">
          {condition}{" "}
          <span className="font-normal text-stone-600">({feed.data?.posts.length ?? 0} posts)</span>
        </h2>
        {info.canEdit && info.actors.length === 0 && (
          <Link to="/drafts/$draftId/cast" params={{ draftId }} className="btn btn-primary">
            Add someone to the cast first
          </Link>
        )}
        {info.canEdit && info.actors.length > 0 && (
          <button
            type="button"
            onClick={addPost}
            disabled={edits.create.isPending}
            className={`btn ${info.posts.length === 0 ? "btn-primary" : ""}`}
          >
            New post here
          </button>
        )}
      </div>
      {feed.data?.posts.length === 0 &&
        (info.posts.length === 0 && info.canEdit ? (
          <FirstSteps info={info} />
        ) : (
          <p className="rounded-lg bg-white p-6 text-center text-stone-600">No posts to show.</p>
        ))}
      {feed.data?.posts.map((shown) => (
        <div
          key={shown.id}
          data-post={shown.id}
          className={highlightId === shown.id ? "rounded-lg ring-2 ring-sky-500" : ""}
        >
          <PlatformProvider platform={info.conditions.find(({ key }) => key === condition)}>
            <FeedPostView
              post={shown}
              renderNote={(contentId) => (
                <>
                  {note(contentId)}
                  {info.canEdit &&
                    kinds.get(contentId) === "comment" &&
                    info.conditions.find(({ key }) => key === condition)?.features.threads && (
                      <details className="mt-1 text-xs">
                        <summary className="cursor-pointer text-stone-600">Add a reply</summary>
                        <div className="mt-1">
                          <AddComment
                            postId={shown.id}
                            replyToId={contentId}
                            info={info}
                            elapsedMs={elapsedMs}
                            postTimeMs={items[contentId]?.timeMs ?? 0}
                            edits={edits}
                          />
                        </div>
                      </details>
                    )}
                </>
              )}
              {...(info.canEdit
                ? {
                    renderBody: (contentId: string, body: string) => (
                      <EditableText
                        value={body}
                        required={kinds.get(contentId) === "comment"}
                        label={`Text of this ${kinds.get(contentId) ?? "post"}`}
                        onSave={(text) =>
                          edits.update.mutate({ itemId: contentId, changes: { body: text } })
                        }
                        onEditing={(editing) => onEditingItem(editing ? contentId : null)}
                      />
                    ),
                    renderTitle: (contentId: string, title: string) => (
                      <EditableText
                        value={title}
                        required={false}
                        label="Title of this post"
                        onSave={(text) =>
                          edits.update.mutate({
                            itemId: contentId,
                            changes: { title: text || null },
                          })
                        }
                        onEditing={(editing) => onEditingItem(editing ? contentId : null)}
                      />
                    ),
                    wrapImage: (image: React.ReactNode) => (
                      <ImageDrop
                        itemId={shown.id}
                        image={image}
                        pictures={items[shown.id]?.pictures ?? []}
                        hasVideo={shown.attachments[0]?.type === "video"}
                        several={
                          info.conditions.find(({ key }) => key === condition)?.features
                            .galleries ?? false
                        }
                        edits={edits}
                      />
                    ),
                    belowComments: (
                      <AddComment
                        postId={shown.id}
                        info={info}
                        elapsedMs={elapsedMs}
                        postTimeMs={items[shown.id]?.timeMs ?? 0}
                        edits={edits}
                      />
                    ),
                  }
                : {})}
            />
          </PlatformProvider>
        </div>
      ))}
    </section>
  );
}

/** Saving keeps a version to try out. Participants don't get it until it's launched. */
/** Saves what's in this draft as a pack, so the team can start other studies from it. */
function SavePack({ draftId, defaultName }: { draftId: string; defaultName: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(defaultName);
  const [description, setDescription] = useState("");

  const save = useMutation({
    mutationFn: () =>
      post<{ status: "saved" | "exists"; name: string }>(`/admin/drafts/${draftId}/pack`, {
        name,
        description,
      }),
  });

  return (
    <>
      <button
        type="button"
        onClick={() => {
          save.reset();
          dialog.current?.showModal();
        }}
        className="btn"
      >
        Save as a pack
      </button>
      <dialog
        ref={dialog}
        aria-label="Save as a pack"
        className="m-auto w-[min(92vw,28rem)] rounded-lg p-4 backdrop:bg-black/50"
      >
        <h2 className="mb-2 text-lg font-semibold">Save as a pack</h2>
        {save.data ? (
          <>
            <p className="mb-3 text-sm">
              {save.data.status === "saved"
                ? `Saved "${save.data.name}". Your team can start new studies from it.`
                : `This is the same as "${save.data.name}", which is already saved.`}
            </p>
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              className="btn btn-primary"
            >
              Done
            </button>
          </>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate();
            }}
          >
            <p className="text-sm text-stone-600">
              This copies the people, posts, and comments as they are now, so your team can start
              other studies from them. Your consent text and study flow stay out of it. Later
              changes here won't change the pack.
            </p>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Name
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                className="rounded border border-stone-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              Description
              <textarea
                rows={2}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className="rounded border border-stone-300 px-2 py-1.5 text-sm"
              />
            </label>
            {save.error && (
              <p role="alert" className="text-sm text-rose-700">
                {save.error.message}
              </p>
            )}
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={save.isPending || !name.trim()}
                className="btn btn-primary"
              >
                Save the pack
              </button>
              <button type="button" onClick={() => dialog.current?.close()} className="btn">
                Cancel
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}

function SaveVersion({ draftId, info }: { draftId: string; info: DraftInfo }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  const freeze = useMutation({
    mutationFn: () =>
      post<{ status: "frozen" | "unchanged"; version: number }>(`/admin/drafts/${draftId}/freeze`),
    onSuccess: async ({ status, version }) => {
      if (status === "unchanged") {
        setMessage(`You haven't changed anything yet, so this is still version ${version}.`);
        return;
      }
      dialog.current?.close();
      // Dropped rather than refreshed, or the list would first show its old versions, and the
      // Launch buttons would move just as someone reaches for one.
      client.removeQueries({ queryKey: ["studies"] });
      await navigate({ to: "/" });
    },
  });

  const errors = info.issues.filter(({ severity }) => severity === "error");
  // A version copies what's saved, so an edit still on its way wouldn't be in it.
  const stillSaving = useIsMutating({ mutationKey: draftEditKey(draftId) }) > 0;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setMessage(null);
          freeze.reset();
          dialog.current?.showModal();
        }}
        className="btn btn-go"
      >
        Save as new version
      </button>
      <dialog
        ref={dialog}
        aria-label="Save as new version"
        className="m-auto w-[min(90vw,30rem)] rounded-lg p-6 backdrop:bg-black/50"
      >
        <h2 className="mb-2 text-lg font-semibold">Save as a new version?</h2>
        {errors.length > 0 ? (
          <>
            <p className="mb-2">These need fixing first:</p>
            <ul className="mb-4 list-disc pl-5 text-sm text-rose-800">
              {errors.map(({ message: text }) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </>
        ) : (
          <ul className="mb-4 list-disc space-y-1 pl-5 text-sm">
            <li>Your edits are already saved in this draft. This makes a copy you can launch.</li>
            <li>
              <strong>Participants won't see it yet.</strong> You can try it out first, then launch
              it from the studies page.
            </li>
            <li>A saved version can't be changed, only replaced by another new version.</li>
          </ul>
        )}
        {message && <p className="mb-4 text-sm">{message}</p>}
        {freeze.error && (
          <p role="alert" className="mb-4 text-sm text-rose-800">
            {freeze.error.message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className="btn">
            Keep editing
          </button>
          {errors.length === 0 && (
            <button
              type="button"
              onClick={() => freeze.mutate()}
              disabled={freeze.isPending || stillSaving}
              className="btn btn-go"
            >
              {stillSaving ? "Waiting for your last change..." : "Save version"}
            </button>
          )}
        </div>
      </dialog>
    </>
  );
}

export function DraftPage() {
  const { draftId } = useParams({ from: "/drafts/$draftId" });
  const info = useQuery({
    queryKey: ["draft", draftId, "info"],
    queryFn: () => get<DraftInfo>(`/admin/drafts/${draftId}`),
  });
  const edits = useDraftEdits(draftId, {
    streams: info.data?.conditions.some(({ layout }) => layout === "live") ?? false,
  });
  const timeline = useTimeline(info.data?.lengthMs ?? 0);
  const [arranging, setArranging] = useState(true);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const others = useDraftPresence(draftId, editingItemId);

  if (!info.data) {
    return null;
  }

  const current = timeline.condition ?? info.data.conditions[0]?.key ?? "";
  const failure =
    edits.update.error ?? edits.create.error ?? edits.remove.error ?? edits.move.error;
  const windowHours = info.data.conditions.find(({ key }) => key === current)?.windowHours ?? null;
  const { lengthMs } = info.data;
  const issues = info.data.issues.filter(({ severity }) => severity === "error");
  const warnings = info.data.issues.filter(({ severity }) => severity === "warning");

  return (
    <div>
      <TimelineControls
        title={
          <>
            {info.data.title}
            <span className={`badge ${info.data.closed ? "" : "badge-wait"}`}>
              {info.data.closed ? "Saved" : "Draft"}
            </span>
          </>
        }
        conditions={info.data.conditions}
        posts={info.data.posts}
        lengthMs={info.data.lengthMs}
        timeline={timeline}
        current={current}
        extra={
          <>
            {info.data.canEdit && <SaveStatus draftId={draftId} editing={editingItemId !== null} />}
            {info.data.canEdit && !info.data.closed && <SheetUpload draftId={draftId} />}
            {info.data.canEdit && <SavePack draftId={draftId} defaultName={info.data.title} />}
            {info.data.canEdit && <SaveVersion draftId={draftId} info={info.data} />}
          </>
        }
      />

      {/* Not pinned with the controls above, or it would cover half the screen while reading the feed. */}
      <div className="border-b border-stone-200 bg-white pb-2">
        <div className="mx-auto max-w-5xl px-4 pt-2 md:px-6">
          {others.length > 0 && (
            <p className="mb-1 text-xs" data-testid="also-here">
              <span className="rounded bg-sky-100 px-2 py-0.5 text-sky-900">
                Also here: {others.map(({ name }) => name).join(", ")}
              </span>
            </p>
          )}
          {info.data.posts.length > 0 && (
            <button
              type="button"
              aria-expanded={arranging}
              onClick={() => setArranging(!arranging)}
              className="text-xs underline"
            >
              {arranging ? "Hide posts on the timeline" : "Show posts on the timeline"}
            </button>
          )}
          {arranging && info.data.posts.length > 0 && (
            <PostTimeline
              posts={info.data.posts}
              lengthMs={lengthMs}
              windowHours={windowHours}
              condition={current}
              elapsedMs={timeline.elapsedMs}
              canEdit={info.data.canEdit}
              onMove={(itemId, timeMs) => edits.move.mutate({ itemId, timeMs })}
              onSelect={(itemId, timeMs) => {
                timeline.setPlaying(false);
                timeline.setElapsedMs(Math.min(lengthMs, Math.max(0, timeMs)));
                setHighlightId(itemId);
              }}
            />
          )}
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 pt-3 text-sm md:px-6">
        <RecentChanges draftId={draftId} canEdit={info.data.canEdit} />
        {info.data.closed && (
          <p className="rounded bg-stone-200 p-3">
            This draft has been saved as a version, so it can't be changed.
          </p>
        )}
        {!info.data.canEdit && !info.data.closed && (
          <p className="rounded bg-stone-200 p-3">You can view this study, but not change it.</p>
        )}
        {failure && (
          <p role="alert" className="rounded bg-rose-100 p-3 text-rose-900">
            That change didn't save: {failure.message}
          </p>
        )}
        {issues.length > 0 && (
          <div className="rounded bg-rose-50 p-3 text-rose-900">
            <p className="font-medium">Fix before saving a version:</p>
            <ul className="list-disc pl-5">
              {issues.map(({ message }) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}
        {warnings.length > 0 && (
          // Open when there are only a few, so they're read rather than skipped.
          <details
            className="mt-2 rounded bg-amber-50 p-3 text-amber-900"
            open={warnings.length <= 3}
          >
            <summary className="cursor-pointer font-medium">
              {warnings.length === 1 ? "1 thing" : `${warnings.length} things`} to check
            </summary>
            <ul className="mt-1 list-disc pl-5">
              {warnings.map(({ message }) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <div className="mx-auto flex max-w-5xl items-start justify-center gap-4 p-3">
        <EditableFeed
          draftId={draftId}
          info={info.data}
          condition={current}
          elapsedMs={timeline.shownElapsedMs}
          edits={edits}
          highlightId={highlightId}
          others={others}
          onEditingItem={setEditingItemId}
        />
        {timeline.compare && timeline.compare !== current && (
          <EditableFeed
            draftId={draftId}
            info={info.data}
            condition={timeline.compare}
            elapsedMs={timeline.shownElapsedMs}
            edits={edits}
            others={others}
            onEditingItem={setEditingItemId}
          />
        )}
      </div>
    </div>
  );
}
