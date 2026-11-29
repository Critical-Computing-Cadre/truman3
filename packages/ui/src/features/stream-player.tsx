import type { FeedAttachment } from "@truman3/core";
import { useCallback, useEffect, useRef, useState } from "react";

// The player on a live stream site (ADR 112). The video is a file, played as if it were happening
// now: it's always at "now minus when the stream began", and nothing lets a viewer pause it, drag
// it, or change its speed. Sound, captions, and full screen are theirs to change.

type Video = Extract<FeedAttachment, { type: "video" }>;

/** How far the video can be from live before it's moved there, in seconds. */
const DRIFT = 2;
/** How often it's checked. */
const CHECK_EVERY_MS = 5000;

/** Where the video should be playing now, and whether it's far enough off to jump there. */
export function liveTarget(
  startedAtMs: number,
  nowMs: number,
  currentTime: number,
): { target: number; jump: boolean } {
  // Never before the start: a video can't be put there, and trying would have it seek forever.
  const target = Math.max(0, (nowMs - startedAtMs) / 1000);
  return { target, jump: Math.abs(target - currentTime) > DRIFT };
}

/** What a spell of watching a stream came to, when it's over. */
export interface StreamWatching {
  playedMs: number;
  soundOn: boolean;
  captionsOn: boolean;
  ended: boolean;
}

export function StreamPlayer({
  video,
  startedAtMs,
  seconds,
  viewers,
  onEnded,
  onWatched,
}: {
  video: Video;
  /**
   * When the stream began, by this device's own clock. The page works that out from how far in
   * the server said the stream was, so a device whose clock is wrong still plays it in step.
   */
  startedAtMs: number;
  /** How long it is. */
  seconds: number;
  viewers: number;
  /** Said when the stream's time is used up. */
  onEnded: () => void;
  /** Said once, when the player goes away or the stream ends. */
  onWatched?: (watching: StreamWatching) => void;
}) {
  const element = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [soundOn, setSoundOn] = useState(false);
  const [volume, setVolume] = useState(1);
  const [captionsOn, setCaptionsOn] = useState(true);
  const played = useRef({ ms: 0, since: 0, soundOn: false, captionsOn: true, reported: false });
  played.current.soundOn = soundOn;
  played.current.captionsOn = captionsOn;

  const report = useCallback(
    (ended: boolean) => {
      const state = played.current;
      const running = state.since ? Date.now() - state.since : 0;
      // Once for a spell, and only if something played. A player that came and went without
      // playing, as React's own double mount does in development, has nothing to say.
      if (state.reported || state.ms + running <= 0) {
        return;
      }
      state.reported = true;
      onWatched?.({
        playedMs: state.ms + running,
        soundOn: state.soundOn,
        captionsOn: state.captionsOn,
        ended,
      });
    },
    [onWatched],
  );

  /** Puts the video where live is, and keeps it playing. */
  const goLive = useCallback(() => {
    const player = element.current;
    if (!player) {
      return;
    }
    const { target, jump } = liveTarget(startedAtMs, Date.now(), player.currentTime);
    if (target >= seconds) {
      player.pause();
      report(true);
      onEnded();
      return;
    }
    if (jump) {
      player.currentTime = target;
    }
    if (player.paused) {
      // A browser may refuse to start with sound. It always allows a muted start.
      player.play()?.catch(() => {
        player.muted = true;
        setSoundOn(false);
        player.play()?.catch(() => {});
      });
    }
  }, [startedAtMs, seconds, onEnded, report]);

  useEffect(() => {
    const player = element.current;
    if (!player) {
      return;
    }
    // A new spell of watching, each time the player is put on the page.
    played.current.ms = 0;
    played.current.since = 0;
    played.current.reported = false;
    goLive();
    const timer = setInterval(goLive, CHECK_EVERY_MS);
    // A reload or a closed tab takes the page away without taking the player off it first.
    const leaving = () => report(false);
    window.addEventListener("pagehide", leaving);
    // Coming back to the tab, or the video catching up after stalling, is when it's furthest off.
    const again = () => goLive();
    const started = () => {
      played.current.since = Date.now();
    };
    const stopped = () => {
      const state = played.current;
      if (state.since) {
        state.ms += Date.now() - state.since;
        state.since = 0;
      }
      // Something paused it: a media key, a headset, the browser. Live doesn't pause.
      if (!document.hidden) {
        goLive();
      }
    };
    document.addEventListener("visibilitychange", again);
    for (const type of ["loadedmetadata", "stalled", "waiting", "seeked", "ratechange"]) {
      player.addEventListener(type, again);
    }
    player.addEventListener("playing", started);
    player.addEventListener("pause", stopped);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", leaving);
      document.removeEventListener("visibilitychange", again);
      for (const type of ["loadedmetadata", "stalled", "waiting", "seeked", "ratechange"]) {
        player.removeEventListener(type, again);
      }
      player.removeEventListener("playing", started);
      player.removeEventListener("pause", stopped);
      report(false);
    };
  }, [goLive, report]);

  // The keys and buttons a device has for pausing and skipping do nothing here.
  useEffect(() => {
    const media = typeof navigator === "undefined" ? undefined : navigator.mediaSession;
    if (!media) {
      return;
    }
    const actions = ["play", "pause", "seekbackward", "seekforward", "seekto", "stop"] as const;
    for (const action of actions) {
      try {
        media.setActionHandler(action, () => {});
      } catch {
        // Not every browser knows every action.
      }
    }
    return () => {
      for (const action of actions) {
        try {
          media.setActionHandler(action, null);
        } catch {
          // As above.
        }
      }
    };
  }, []);

  useEffect(() => {
    const player = element.current;
    if (player) {
      player.muted = !soundOn;
      player.volume = volume;
      player.playbackRate = 1;
      for (const track of Array.from(player.textTracks ?? [])) {
        track.mode = captionsOn ? "showing" : "hidden";
      }
    }
  }, [soundOn, volume, captionsOn]);

  const button =
    "flex items-center gap-1.5 rounded-full bg-[#000]/60 px-3 py-1.5 text-sm font-semibold text-[#fff]";
  return (
    <div ref={frame} className="relative aspect-video w-full overflow-hidden bg-[#000]">
      <video
        ref={element}
        src={video.url}
        poster={video.posterUrl}
        muted
        playsInline
        autoPlay
        preload="auto"
        disablePictureInPicture
        disableRemotePlayback
        controlsList="nodownload noplaybackrate nofullscreen noremoteplayback"
        onContextMenu={(event) => event.preventDefault()}
        aria-label="Live stream"
        className="h-full w-full object-contain"
      >
        {video.captionsUrl && (
          <track kind="captions" src={video.captionsUrl} srcLang="en" label="Captions" default />
        )}
      </video>
      <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
        <span className="rounded bg-[#dc2626] px-1.5 py-0.5 text-xs font-bold tracking-wide text-[#fff]">
          LIVE
        </span>
        <span className="rounded bg-[#000]/60 px-1.5 py-0.5 text-xs font-semibold text-[#fff]">
          {viewers.toLocaleString("en-US")} watching
        </span>
      </div>
      <div className="absolute right-3 bottom-3 left-3 flex flex-wrap items-center gap-2">
        {video.hasSound !== false &&
          (soundOn ? (
            <>
              <button type="button" className={button} onClick={() => setSoundOn(false)}>
                Mute
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={volume}
                aria-label="Volume"
                onChange={(event) => setVolume(Number(event.target.value))}
                className="w-24 accent-[#fff]"
              />
            </>
          ) : (
            <button type="button" className={button} onClick={() => setSoundOn(true)}>
              Tap for sound
            </button>
          ))}
        {video.captionsUrl && (
          <button
            type="button"
            aria-pressed={captionsOn}
            className={captionsOn ? `${button} !bg-[#fff] !text-[#000]` : button}
            onClick={() => setCaptionsOn(!captionsOn)}
          >
            Captions
          </button>
        )}
        <button
          type="button"
          className={`${button} ml-auto`}
          onClick={() => {
            if (document.fullscreenElement) {
              document.exitFullscreen?.();
            } else {
              frame.current?.requestFullscreen?.();
            }
          }}
        >
          Full screen
        </button>
      </div>
    </div>
  );
}
