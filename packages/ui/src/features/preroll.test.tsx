import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AdWhy, AdWhyContext } from "./ad-why.tsx";
import { type Preroll, PrerollContext, PrerollPlayer } from "./preroll.tsx";

// jsdom has no media playback, so each video here is told by hand what it's doing.
let plays: { resolve: () => void; reject: (error: unknown) => void }[] = [];
let pauses = 0;

beforeEach(() => {
  plays = [];
  pauses = 0;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        plays.push({ resolve, reject });
      }),
  );
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    pauses += 1;
    this.dispatchEvent(new Event("pause"));
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const PREROLL: Preroll = {
  ad: {
    id: "coffee",
    url: "https://cdn.example.com/ad.mp4",
    posterUrl: null,
    advertiser: "Hollowbean Coffee",
    label: "Ad",
    link: null,
  },
  skipAfter: 5,
  onDone: () => {},
  onReport: () => {},
};

const adWhy = (openKey: string | null): AdWhy => ({
  pageText: "Businesses pay.",
  adLabels: true,
  open: () => {},
  openKey,
});

function Player({ openKey }: { openKey: string | null }) {
  return (
    <AdWhyContext.Provider value={adWhy(openKey)}>
      <PrerollContext.Provider value={PREROLL}>
        <PrerollPlayer />
      </PrerollContext.Provider>
    </AdWhyContext.Provider>
  );
}

describe("a pre-roll while its why sheet is open", () => {
  it("doesn't start behind a sheet opened before it began playing", async () => {
    const { container, rerender } = render(<Player openKey={null} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    expect(plays).toHaveLength(1);
    // The sheet opens while the first play() hasn't settled: the video still says it's paused.
    rerender(<Player openKey="coffee" />);
    // Then it starts.
    await act(async () => {
      plays[0]?.resolve();
      video.dispatchEvent(new Event("playing"));
    });
    expect(pauses).toBe(1);

    // Closing the sheet starts it again.
    rerender(<Player openKey={null} />);
    expect(plays).toHaveLength(2);
  });

  it("doesn't try again muted when the first play() was cut short by the sheet", async () => {
    const { container, rerender } = render(<Player openKey={null} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    rerender(<Player openKey="coffee" />);
    await act(async () => {
      plays[0]?.reject(new DOMException("The play() request was interrupted.", "AbortError"));
    });
    expect(video.muted).toBe(false);
    expect(plays).toHaveLength(1);
  });

  it("tries again muted when the browser won't play it with sound", async () => {
    const { container } = render(<Player openKey={null} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    await act(async () => {
      plays[0]?.reject(new DOMException("Not allowed.", "NotAllowedError"));
    });
    expect(video.muted).toBe(true);
    expect(plays).toHaveLength(2);
  });
});
