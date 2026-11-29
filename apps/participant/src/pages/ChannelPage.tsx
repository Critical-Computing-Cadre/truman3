import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChatModeration, moderateLines } from "@truman3/core";
import {
  Avatar,
  type ChatLineView,
  type ChatWait,
  countWords,
  dueLines,
  mergeLines,
  StreamChat,
  StreamPlayer,
  type StreamWatching,
  useFeature,
} from "@truman3/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, get, meQuery, post } from "../api.ts";
import { flushTracking, track } from "../tracking.ts";
import { ProfilePage, REPORT_REASONS } from "./ProfilePage.tsx";
import { type Channel, clock } from "./StreamsPage.tsx";

// A channel on a live stream site (ADR 112): its stream if it's live, and who it is. While the
// stream is open the page tells the server so every couple of seconds, which is the record of
// being there. The answer has how many are watching, and the chat (ADR 113): scripted lines for
// the minute ahead, which the page shows each at its second, and whatever has just been said.

/** How often the page says it's here, and asks for chat. */
const HERE_EVERY_MS = 2000;
/** How often it checks whether a scripted line's second has come. */
const CHAT_TICK_MS = 250;
/** How often it gives a line the cast's model is writing the chance to be written (ADR 113). */
const WRITE_EVERY_MS = 5000;
/** How long a heart floats for. */
const HEART_MS = 1600;

interface Chat {
  scripted: ChatLineView[];
  arrived: ChatLineView[];
  scriptedThrough: number;
  /** What a moderator has done that's in force (ADR 114). */
  moderation: ChatModeration & {
    pinned: ChatLineView | null;
    slowSeconds: number;
    wait: { seconds: number; why: "timeout" | "slow"; reason?: string } | null;
  };
}

const NO_MODERATION: ChatModeration = { removed: [], timeouts: [] };

/** Counts down to a stream that hasn't started, then asks again. */
function StartsIn({ startedAt, onStart }: { startedAt: string; onStart: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const left = (Date.parse(startedAt) - now) / 1000;
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (left <= 0) {
      onStart();
    }
  }, [left, onStart]);
  return <p className="text-lg font-semibold">Starts in {clock(left)}</p>;
}

export function ChannelPage({ username }: { username: string }) {
  const client = useQueryClient();
  const key = ["stream", username];
  const path = `/streams/${encodeURIComponent(username)}`;
  const channel = useQuery({ queryKey: key, queryFn: () => get<Channel>(path) });
  const refresh = useCallback(() => {
    client.invalidateQueries({ queryKey: ["stream", username] });
    client.invalidateQueries({ queryKey: ["streams"] });
  }, [client, username]);

  const stream = channel.data?.stream;
  const live = stream?.status === "live";
  const streamId = stream?.id;
  const streamStartedAt = stream?.startedAt;
  const streamSeconds = stream?.seconds;

  // When the stream began by this device's clock, from how far in the server said it was. A
  // device whose clock is minutes off still plays in step with the server, which decides when the
  // stream is over. Worked out once for a stream, so the player isn't moved by each new answer.
  const localStart = useRef<{ id: string; ms: number } | null>(null);
  if (live && stream && localStart.current?.id !== stream.id) {
    localStart.current = { id: stream.id, ms: Date.now() - stream.secondsIn * 1000 };
  }

  // The chat: what's showing, scripted lines waiting for their second, and how far the page has
  // got, which it tells the server so each line comes once.
  const [lines, setLines] = useState<ChatLineView[]>([]);
  const waiting = useRef<ChatLineView[]>([]);
  const got = useRef<{ scriptedThrough?: number }>({});
  // What a moderator has done (ADR 114): applied to the lines here, and shown around the box.
  const moderation = useRef<ChatModeration>(NO_MODERATION);
  const [pinned, setPinned] = useState<ChatLineView | null>(null);
  const [slowSeconds, setSlowSeconds] = useState(0);
  const [wait, setWait] = useState<ChatWait | null>(null);
  const chatOf = useRef<string | null>(null);
  if (chatOf.current !== (streamId ?? null)) {
    chatOf.current = streamId ?? null;
    waiting.current = [];
    got.current = {};
    moderation.current = NO_MODERATION;
    if (pinned) {
      setPinned(null);
    }
    if (slowSeconds) {
      setSlowSeconds(0);
    }
    if (wait) {
      setWait(null);
    }
    if (lines.length > 0) {
      setLines([]);
    }
  }
  const secondsInNow = useCallback(
    () => (localStart.current ? (Date.now() - localStart.current.ms) / 1000 : 0),
    [],
  );
  const takeChat = useCallback(
    (chat: Chat | undefined) => {
      if (!chat) {
        return;
      }
      const first = got.current.scriptedThrough === undefined;
      got.current = { scriptedThrough: chat.scriptedThrough };
      const { pinned: pin, slowSeconds: slow, wait: held, ...inForce } = chat.moderation;
      moderation.current = inForce;
      setPinned((had) => (had?.id === pin?.id ? had : pin));
      setSlowSeconds(slow);
      // Kept as it is unless the server's count differs by more than the ask's own delay, so the
      // countdown doesn't jump about.
      setWait((had) => {
        if (!held) {
          return had && had.untilMs > Date.now() && had.why === "slow" ? had : null;
        }
        const untilMs = Date.now() + held.seconds * 1000;
        return had && had.why === held.why && Math.abs(had.untilMs - untilMs) < 2000
          ? had
          : { untilMs, why: held.why, reason: held.reason };
      });
      const { due, waiting: later } = dueLines(
        moderateLines(mergeLines(waiting.current, chat.scripted), inForce, secondsInNow()),
        secondsInNow(),
      );
      waiting.current = later;
      // What was already there when they arrived goes in by its time. After that, a line goes at
      // the bottom when it comes.
      const incoming = first
        ? [...due, ...chat.arrived].sort((a, b) => a.at - b.at)
        : [...due, ...chat.arrived];
      // What a moderator has removed or cleared since is taken out of what's already showing.
      setLines((have) => {
        const merged = mergeLines(have, incoming);
        const now = moderateLines(merged, inForce, secondsInNow());
        return now.length === merged.length && now.every((line, at) => line === merged[at])
          ? merged
          : now;
      });
    },
    [secondsInNow],
  );

  // Being here, said every couple of seconds while it's live and the page is in front. A tab left
  // in the background isn't watching. The answer has the count as it is now, and the chat.
  useEffect(() => {
    if (!live) {
      return;
    }
    // Which stream this was asked about. An answer that comes back after they've moved to
    // another stream, or this one has ended and the next begun, isn't for the chat now showing.
    const askedAbout = streamId;
    const here = () =>
      document.hidden
        ? Promise.resolve()
        : post<Channel & { chat?: Chat }>(`${path}/here`, got.current)
            .then(({ chat, ...latest }) => {
              if (chatOf.current !== askedAbout || latest.stream?.id !== askedAbout) {
                chat = undefined;
              }
              takeChat(chat);
              client.setQueryData<Channel>(["stream", username], (old): Channel => {
                // The video is the one the player already has, so it isn't handed a new one to load.
                const video = latest.stream?.video ?? old?.stream?.video;
                return latest.stream && video
                  ? { ...latest, stream: { ...latest.stream, video } }
                  : latest;
              });
            })
            .catch(() => {});
    here();
    const timer = setInterval(here, HERE_EVERY_MS);
    document.addEventListener("visibilitychange", here);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", here);
    };
  }, [live, path, client, username, takeChat, streamId]);

  // Each scripted line shows at its second, by the stream's clock, so chat and video keep step.
  useEffect(() => {
    if (!live) {
      return;
    }
    const timer = setInterval(() => {
      const at = secondsInNow();
      const { due, waiting: later } = dueLines(waiting.current, at);
      waiting.current = later;
      // A line on a timer to be removed goes when the stream gets there.
      setLines((have) => {
        const merged = mergeLines(have, moderateLines(due, moderation.current, at));
        return merged.some(
          ({ removed, removedAt }) => !removed && removedAt !== undefined && removedAt <= at,
        )
          ? moderateLines(merged, moderation.current, at)
          : merged;
      });
    }, CHAT_TICK_MS);
    // An answer a model has to write is written in the background, when the page asks who they
    // are. While a stream is open that's asked often, so an answer isn't long in coming.
    const writing = setInterval(() => {
      if (!document.hidden) {
        client.invalidateQueries({ queryKey: meQuery.queryKey });
      }
    }, WRITE_EVERY_MS);
    return () => {
      clearInterval(timer);
      clearInterval(writing);
    };
  }, [live, client, secondsInNow]);

  const me = useQuery(meQuery);
  const say = useMutation({
    mutationFn: (text: string) => post<ChatLineView>(`${path}/chat`, { text }),
    onSuccess: (line) => {
      setLines((have) => mergeLines(have, [line]));
      // Slow mode counts from the line just said.
      if (slowSeconds > 0) {
        setWait({ untilMs: Date.now() + slowSeconds * 1000, why: "slow" });
      }
    },
    // Refused by a timeout or slow mode (ADR 114): the box says how long, and keeps their words.
    onError: (error) => {
      const refusal = error instanceof ApiError && error.status === 429 ? error.body : null;
      if (refusal && typeof refusal.secondsLeft === "number") {
        setWait({
          untilMs: Date.now() + refusal.secondsLeft * 1000,
          why: refusal.why === "timeout" ? "timeout" : "slow",
          reason: typeof refusal.reason === "string" ? refusal.reason : undefined,
        });
      }
    },
  });
  const [hearts, setHearts] = useState<{ id: number; left: number }[]>([]);
  const heart = useCallback(() => {
    const id = Date.now() + Math.random();
    setHearts((have) => [...have, { id, left: 70 + Math.random() * 22 }]);
    setTimeout(() => setHearts((have) => have.filter((one) => one.id !== id)), HEART_MS);
    post(`${path}/heart`).catch(() => {});
  }, [path]);
  const reporting = useFeature("reporting");
  const blocking = useFeature("blocking");
  const act = useMutation({
    mutationFn: ({ who, ...body }: { who: string; action: "block" | "report"; reason?: string }) =>
      post(`/actors/${encodeURIComponent(who)}/relation`, body),
    onSuccess: (_done, { who, action }) => {
      // Someone they've blocked is gone from chat at once, and stays gone.
      if (action === "block") {
        waiting.current = waiting.current.filter(({ author }) => author.username !== who);
        setLines((have) => have.filter(({ author }) => author.username !== who));
      }
    },
  });

  const watched = useCallback(
    (watching: StreamWatching) => {
      if (!streamId || !streamStartedAt || streamSeconds === undefined) {
        return;
      }
      const at = Math.max(0, (Date.now() - Date.parse(streamStartedAt)) / 1000);
      track({
        type: "video.watched",
        targetContentId: streamId,
        payload: {
          playedMs: watching.playedMs,
          seconds: streamSeconds,
          furthestSeconds: Math.min(streamSeconds, at),
          ended: watching.ended ? 1 : 0,
          plays: 1,
          pauses: 0,
          seeks: 0,
          soundOn: watching.soundOn,
          captionsOn: watching.captionsOn,
          surface: "stream",
        },
      });
      flushTracking();
    },
    // Only the stream's identity and length, so a new count of viewers doesn't make a new callback.
    [streamId, streamStartedAt, streamSeconds],
  );

  const relate = useMutation({
    mutationFn: (action: "follow" | "unfollow") =>
      post(`/actors/${encodeURIComponent(username)}/relation`, { action }),
    onSettled: refresh,
  });

  // Not a channel: the participant's own page, or someone in the cast who doesn't stream. Only
  // when the server says there's no such channel, never because one request failed.
  if (channel.error instanceof ApiError && channel.error.status === 404) {
    return <ProfilePage />;
  }
  if (!channel.data) {
    return null;
  }
  const { name, bio, pictureUrl, following, followerCount, badge, lastLiveAt } = channel.data;
  // The chat stays beside a stream that has just ended, saying so, until they leave the page.
  const hadChat = lines.length > 0 || live;
  return (
    <div
      className={`mx-auto max-w-[110rem] pt-2 ${hadChat ? "md:grid md:grid-cols-[minmax(0,1fr)_21rem] md:gap-0" : ""}`}
    >
      <style>
        {
          "@keyframes stream-heart{from{transform:translateY(0) scale(1);opacity:1}to{transform:translateY(-11rem) scale(1.6);opacity:0}}"
        }
      </style>
      <div className="min-w-0 space-y-4">
        {live && stream?.video ? (
          <div className="relative">
            <StreamPlayer
              key={stream.id}
              video={stream.video}
              startedAtMs={localStart.current?.ms ?? Date.parse(stream.startedAt)}
              seconds={stream.seconds}
              viewers={stream.viewers}
              onEnded={refresh}
              onWatched={watched}
            />
            {hearts.map(({ id, left }) => (
              <span
                key={id}
                aria-hidden="true"
                data-testid="heart"
                className="pointer-events-none absolute bottom-12 text-2xl text-[#f43f5e]"
                style={{
                  left: `${left}%`,
                  animation: `stream-heart ${HEART_MS}ms ease-out forwards`,
                }}
              >
                ♥
              </span>
            ))}
          </div>
        ) : (
          <div
            data-testid="offline"
            className="flex aspect-video w-full flex-col items-center justify-center gap-2 bg-stone-100 text-center"
          >
            {stream ? (
              <>
                <p className="text-sm font-semibold tracking-wide text-stone-600 uppercase">
                  {stream.title}
                </p>
                <StartsIn startedAt={stream.startedAt} onStart={refresh} />
              </>
            ) : (
              <>
                <p className="rounded bg-stone-300 px-2 py-0.5 text-xs font-bold tracking-wide text-stone-800">
                  OFFLINE
                </p>
                <p className="text-lg font-semibold">{name} is offline</p>
                {lastLiveAt && (
                  <p className="text-sm text-stone-600">
                    Last live{" "}
                    {new Date(lastLiveAt).toLocaleString(undefined, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </p>
                )}
              </>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-start gap-4 px-3 sm:px-0">
          <Avatar seed={username} url={pictureUrl} size="h-14 w-14" />
          <div className="min-w-0 flex-1">
            {live && stream && <h1 className="text-xl font-bold">{stream.title}</h1>}
            <p className={live ? "font-semibold" : "text-xl font-bold"}>
              {name}
              {badge && (
                <span className="ml-2 rounded bg-accent-soft px-1.5 py-0.5 text-xs font-semibold">
                  {badge}
                </span>
              )}
            </p>
            {live && stream?.category && <p className="text-sm text-accent">{stream.category}</p>}
            {followerCount !== undefined && (
              <p className="text-sm text-stone-600">{countWords(followerCount)} followers</p>
            )}
            {bio && <p className="mt-2 text-sm">{bio}</p>}
          </div>
          <button
            type="button"
            aria-pressed={following}
            disabled={relate.isPending}
            onClick={() => relate.mutate(following ? "unfollow" : "follow")}
            className={`rounded-md px-4 py-2 text-sm font-semibold ${
              following ? "bg-stone-100 text-stone-900" : "bg-accent-fill text-on-accent"
            }`}
          >
            {following ? "Following" : "Follow"}
          </button>
        </div>
      </div>
      {hadChat && (
        <div className="h-[28rem] md:sticky md:top-14 md:h-[calc(100dvh-4.5rem)]">
          <StreamChat
            lines={lines}
            ended={!live}
            sending={say.isPending}
            viewer={
              me.data ? { username: me.data.username, pictureUrl: me.data.pictureUrl } : undefined
            }
            pinned={pinned}
            slowSeconds={slowSeconds}
            wait={wait}
            onSend={(text) => say.mutateAsync(text)}
            onHeart={heart}
            reportReasons={REPORT_REASONS}
            {...(reporting
              ? {
                  onReport: (who: string, reason: string) =>
                    act.mutate({ who, action: "report", reason }),
                }
              : {})}
            {...(blocking
              ? { onBlock: (who: string) => act.mutate({ who, action: "block" }) }
              : {})}
          />
        </div>
      )}
    </div>
  );
}
