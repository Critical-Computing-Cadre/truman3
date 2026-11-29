import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { FeedAttachment } from "@truman3/core";
import { Avatar, countWords } from "@truman3/ui";
import { get } from "../api.ts";

// A live stream site (ADR 112). Its home is its channels: who's live, who's about to be, and who
// isn't. There's no feed of posts.

export interface StreamNow {
  id: string;
  title: string;
  category?: string;
  status: "live" | "upcoming";
  startedAt: string;
  seconds: number;
  secondsIn: number;
  viewers: number;
  posterUrl?: string;
  video?: Extract<FeedAttachment, { type: "video" }>;
}

export interface Channel {
  username: string;
  name: string;
  pictureUrl: string | null;
  bio: string;
  badge?: string;
  following: boolean;
  followerCount?: number;
  stream?: StreamNow;
  lastLiveAt?: string;
}

/** How often the list is asked for again, so a stream that starts or ends shows without a reload. */
const REFRESH_MS = 15_000;

/** "4:12", for how long until something starts. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function LiveCard({ channel, stream }: { channel: Channel; stream: StreamNow }) {
  const live = stream.status === "live";
  return (
    <Link
      to="/u/$username"
      params={{ username: channel.username }}
      className="group block"
      data-testid="channel-card"
    >
      <div className="relative aspect-video overflow-hidden rounded-lg bg-stone-200">
        {stream.posterUrl && (
          <img src={stream.posterUrl} alt="" className="h-full w-full object-cover" />
        )}
        {live ? (
          <span className="absolute top-2 left-2 rounded bg-[#dc2626] px-1.5 py-0.5 text-xs font-bold tracking-wide text-[#fff]">
            LIVE
          </span>
        ) : (
          <span className="absolute top-2 left-2 rounded bg-[#000]/70 px-1.5 py-0.5 text-xs font-semibold text-[#fff]">
            Starts in {clock(-stream.secondsIn)}
          </span>
        )}
        {live && (
          <span className="absolute bottom-2 left-2 rounded bg-[#000]/70 px-1.5 py-0.5 text-xs text-[#fff]">
            {countWords(stream.viewers)} watching
          </span>
        )}
      </div>
      <div className="mt-2 flex gap-3">
        <Avatar seed={channel.username} url={channel.pictureUrl} size="h-10 w-10" />
        <div className="min-w-0">
          <p className="truncate font-semibold group-hover:text-accent">{stream.title}</p>
          <p className="truncate text-sm text-stone-600">{channel.name}</p>
          {stream.category && <p className="truncate text-sm text-stone-600">{stream.category}</p>}
        </div>
      </div>
    </Link>
  );
}

export function StreamsPage() {
  const streams = useQuery({
    queryKey: ["streams"],
    queryFn: () => get<{ visit: number; channels: Channel[] }>("/streams"),
    refetchInterval: REFRESH_MS,
  });
  if (!streams.data) {
    return null;
  }
  const on = streams.data.channels.filter((channel) => channel.stream);
  const offline = streams.data.channels.filter((channel) => !channel.stream);
  return (
    <div className="mx-auto max-w-[110rem] space-y-8 px-3 pt-4 sm:px-0">
      <section aria-labelledby="live-now">
        <h1 id="live-now" className="mb-3 text-xl font-bold">
          Live channels
        </h1>
        {on.length === 0 ? (
          <p className="text-stone-600">Nobody is live right now.</p>
        ) : (
          <div className="grid gap-x-4 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {on.map((channel) => (
              <LiveCard
                key={channel.username}
                channel={channel}
                stream={channel.stream as StreamNow}
              />
            ))}
          </div>
        )}
      </section>
      {offline.length > 0 && (
        <section aria-labelledby="offline">
          <h2 id="offline" className="mb-3 text-lg font-bold">
            Offline
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {offline.map((channel) => (
              <li key={channel.username}>
                <Link
                  to="/u/$username"
                  params={{ username: channel.username }}
                  className="flex items-center gap-3 rounded-lg p-2 hover:bg-stone-100"
                >
                  <Avatar seed={channel.username} url={channel.pictureUrl} size="h-10 w-10" />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{channel.name}</span>
                    <span className="block truncate text-sm text-stone-600">Offline</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
