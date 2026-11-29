import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Avatar, countWords, StreamPlayer, type StreamWatching } from "@truman3/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, get, post } from "../api.ts";
import { flushTracking, track } from "../tracking.ts";
import { ProfilePage } from "./ProfilePage.tsx";
import { type Channel, clock } from "./StreamsPage.tsx";

// A channel on a live stream site (ADR 112): its stream if it's live, and who it is. While the
// stream is open the page tells the server so every few seconds, which is the record of being
// there, and gets back how many are watching.

/** How often the page says it's here. */
const HERE_EVERY_MS = 5000;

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

  // Being here, said every few seconds while it's live and the page is in front. A tab left in
  // the background isn't watching. The answer has the count as it is now.
  useEffect(() => {
    if (!live) {
      return;
    }
    const here = () =>
      document.hidden
        ? Promise.resolve()
        : post<Channel>(`${path}/here`)
            .then((latest) =>
              client.setQueryData<Channel>(["stream", username], (old): Channel => {
                // The video is the one the player already has, so it isn't handed a new one to load.
                const video = latest.stream?.video ?? old?.stream?.video;
                return latest.stream && video
                  ? { ...latest, stream: { ...latest.stream, video } }
                  : latest;
              }),
            )
            .catch(() => {});
    here();
    const timer = setInterval(here, HERE_EVERY_MS);
    document.addEventListener("visibilitychange", here);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", here);
    };
  }, [live, path, client, username]);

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
  return (
    <div className="mx-auto max-w-[80rem] space-y-4 pt-2">
      {live && stream?.video ? (
        <StreamPlayer
          key={stream.id}
          video={stream.video}
          startedAtMs={localStart.current?.ms ?? Date.parse(stream.startedAt)}
          seconds={stream.seconds}
          viewers={stream.viewers}
          onEnded={refresh}
          onWatched={watched}
        />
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
  );
}
