import { describe, expect, it } from "vitest";
import { stayConnected } from "./live.ts";

/** A pretend browser: connections that only remember what was asked of them, and a tab to hide. */
function browserAt() {
  let visible = true;
  let looking: (() => void) | null = null;
  const opened: (EventTarget & { closed: boolean; close: () => void })[] = [];
  return {
    opened,
    open: () => {
      const source = Object.assign(new EventTarget(), {
        closed: false,
        close: () => {
          source.closed = true;
        },
      });
      opened.push(source);
      return source;
    },
    tab: {
      visible: () => visible,
      onChange: (run: () => void) => {
        looking = run;
        return () => {
          looking = null;
        };
      },
    },
    show: (value: boolean) => {
      visible = value;
      looking?.();
    },
  };
}
const message = (kind: string, data = "{}") => new MessageEvent(kind, { data });

describe("staying connected for live updates", () => {
  it("passes on what it's told, until it's stopped", () => {
    const browser = browserAt();
    const told: string[] = [];
    const stop = stayConnected(browser.open, browser.tab, (kind) => told.push(kind));
    browser.opened[0]?.dispatchEvent(message("feed"));
    browser.opened[0]?.dispatchEvent(message("messages"));
    stop();
    browser.opened[0]?.dispatchEvent(message("feed"));
    browser.show(true);
    expect(told).toEqual(["feed", "messages"]);
    expect(browser.opened.map(({ closed }) => closed)).toEqual([true]);
  });

  it("waits until it's looked at again once a newer page has taken its place", () => {
    const browser = browserAt();
    const told: string[] = [];
    stayConnected(browser.open, browser.tab, (kind) => told.push(kind));
    // Looking away and back is nothing to a page that's connected.
    browser.show(false);
    browser.show(true);
    expect(browser.opened).toHaveLength(1);

    browser.show(false);
    browser.opened[0]?.dispatchEvent(message("replaced"));
    expect(browser.opened.map(({ closed }) => closed)).toEqual([true]);
    browser.show(true);
    expect(browser.opened.map(({ closed }) => closed)).toEqual([true, false]);
    browser.opened[1]?.dispatchEvent(message("notifications"));
    expect(told).toEqual(["notifications"]);
  });
});
