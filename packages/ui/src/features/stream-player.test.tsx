import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
        startedAt={new Date(Date.now() - 60_000).toISOString()}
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
});
