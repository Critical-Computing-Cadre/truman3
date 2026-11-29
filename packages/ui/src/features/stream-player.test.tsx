import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveTarget, StreamPlayer } from "./stream-player.tsx";

describe("where a live video should be", () => {
  const started = Date.parse("2027-01-01T12:00:00Z");

  it("is however long ago the stream started", () => {
    expect(liveTarget(started, started + 720_000, 720).target).toBe(720);
    expect(liveTarget(started, started + 725_500, 720).target).toBe(725.5);
  });

  it("jumps only when the video has drifted more than a couple of seconds", () => {
    expect(liveTarget(started, started + 60_000, 59).jump).toBe(false);
    expect(liveTarget(started, started + 60_000, 61.5).jump).toBe(false);
    expect(liveTarget(started, started + 60_000, 55).jump).toBe(true);
    expect(liveTarget(started, started + 60_000, 0).jump).toBe(true);
    // Dragged or skipped ahead somehow: back to live.
    expect(liveTarget(started, started + 60_000, 90).jump).toBe(true);
  });

  it("is never before the start, and doesn't jump when the video is already there", () => {
    expect(liveTarget(started, started - 5_000, 0)).toEqual({ target: 0, jump: false });
  });
});

describe("the player for a stream", () => {
  afterEach(cleanup);
  const video = {
    type: "video" as const,
    url: "http://media.test/launch.mp4",
    seconds: 1800,
    hasSound: true,
    captionsUrl: "/api/captions/x.vtt",
  };
  const player = () =>
    render(
      <StreamPlayer
        video={video}
        startedAtMs={Date.now() - 60_000}
        seconds={1800}
        viewers={1234}
        onEnded={() => {}}
      />,
    );

  it("has no way to pause it, drag it, or change its speed", () => {
    player();
    const element = screen.getByLabelText("Live stream") as HTMLVideoElement;
    expect(element.controls).toBe(false);
    expect(element.hasAttribute("controls")).toBe(false);
    expect(element.getAttribute("controlslist")).toContain("noplaybackrate");
    expect(element.hasAttribute("disablepictureinpicture")).toBe(true);
    expect(screen.queryByRole("button", { name: /pause|play$/i })).toBeNull();
    expect(screen.queryByRole("slider", { name: /seek|progress|time/i })).toBeNull();
  });

  it("says it's live, how many are watching, and offers sound, captions, and full screen", () => {
    player();
    expect(screen.getByText("LIVE")).toBeTruthy();
    expect(screen.getByText("1,234 watching")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tap for sound" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Captions" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeTruthy();
  });

  it("turns the sound on when asked, and then offers to mute and a volume", () => {
    player();
    fireEvent.click(screen.getByRole("button", { name: "Tap for sound" }));
    expect(screen.getByRole("button", { name: "Mute" })).toBeTruthy();
    expect(screen.getByRole("slider", { name: "Volume" })).toBeTruthy();
  });

  it("reports a spell of watching once, when it's over, and not one where nothing played", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
    const watched = vi.fn();
    const mounted = render(
      <StrictMode>
        <StreamPlayer
          video={video}
          startedAtMs={Date.now() - 60_000}
          seconds={1800}
          viewers={10}
          onEnded={() => {}}
          onWatched={watched}
        />
      </StrictMode>,
    );
    // React mounts, unmounts, and mounts again in development. Nothing has played yet.
    expect(watched).not.toHaveBeenCalled();
    fireEvent.playing(screen.getByLabelText("Live stream"));
    vi.setSystemTime(new Date("2027-01-01T12:00:08Z"));
    mounted.unmount();
    expect(watched).toHaveBeenCalledTimes(1);
    expect(watched).toHaveBeenCalledWith({
      playedMs: 8000,
      soundOn: false,
      captionsOn: true,
      ended: false,
    });
    vi.useRealTimers();
  });

  it("reports when the page is closed or reloaded, not only when the player goes away", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
    const watched = vi.fn();
    render(
      <StreamPlayer
        video={video}
        startedAtMs={Date.now() - 60_000}
        seconds={1800}
        viewers={10}
        onEnded={() => {}}
        onWatched={watched}
      />,
    );
    fireEvent.playing(screen.getByLabelText("Live stream"));
    vi.setSystemTime(new Date("2027-01-01T12:00:03Z"));
    window.dispatchEvent(new Event("pagehide"));
    expect(watched).toHaveBeenCalledTimes(1);
    expect(watched.mock.calls[0]?.[0]).toMatchObject({ playedMs: 3000 });
    vi.useRealTimers();
  });
});
