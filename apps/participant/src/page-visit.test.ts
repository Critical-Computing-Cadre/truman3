import { describe, expect, it } from "vitest";
import { createPageVisit, type PageVisitEvent } from "./page-visit.ts";

/** A pretend browser: a clock to move, a tab to hide, and timeouts that run when told. */
function browserAt() {
  let time = 0;
  let visible = true;
  const sent: PageVisitEvent[] = [];
  let timeouts: (() => void)[] = [];
  return {
    browser: {
      send: (event: PageVisitEvent) => sent.push(event),
      now: () => time,
      tabVisible: () => visible,
      depth: () => 0.5,
      later: (run: () => void) => {
        timeouts.push(run);
        return () => {
          timeouts = timeouts.filter((waiting) => waiting !== run);
        };
      },
    },
    sent,
    advance: (ms: number) => {
      time += ms;
    },
    setVisible: (value: boolean) => {
      visible = value;
    },
    runTimeouts: () => {
      const due = timeouts;
      timeouts = [];
      for (const run of due) run();
    },
  };
}

describe("createPageVisit", () => {
  it("doesn't count time with the tab hidden", () => {
    const { browser, sent, advance } = browserAt();
    const visit = createPageVisit("help", "written", "settings", browser);

    visit.shown();
    advance(100);
    visit.tabChanged(false);
    advance(60_000);
    visit.tabChanged(true);
    advance(300);
    visit.pageHide();

    expect(sent.at(-1)).toEqual({
      type: "site_page.left",
      payload: { page: "help", kind: "written", ms: 400, scrolled: 0.5 },
    });
  });

  it("doesn't count time before the page shows in a hidden tab", () => {
    const { browser, sent, advance, setVisible } = browserAt();
    setVisible(false);
    const visit = createPageVisit("help", "written", "settings", browser);

    visit.shown();
    advance(5_000);
    visit.tabChanged(true);
    advance(200);
    visit.pageHide();

    expect(sent.at(-1)?.payload).toMatchObject({ ms: 200 });
  });

  it("treats React showing the page again straight away as one opening", () => {
    const { browser, sent, runTimeouts } = browserAt();
    const visit = createPageVisit("help", "written", "settings", browser);

    visit.shown();
    visit.hidden();
    visit.shown();
    runTimeouts();

    expect(sent.map(({ type }) => type)).toEqual(["site_page.opened"]);
  });

  it("records leaving a page a moment after it goes", () => {
    const { browser, sent, runTimeouts } = browserAt();
    const visit = createPageVisit("help", "written", "settings", browser);

    visit.shown();
    visit.hidden();
    expect(sent.map(({ type }) => type)).toEqual(["site_page.opened"]);
    runTimeouts();

    expect(sent.map(({ type }) => type)).toEqual(["site_page.opened", "site_page.left"]);
  });

  it("records leaving one page before opening the next one, and only once", () => {
    const { browser, sent, runTimeouts } = browserAt();
    const help = createPageVisit("help", "written", "settings", browser);
    const about = createPageVisit("about", "written", "help", browser);

    help.shown();
    help.hidden();
    about.shown();
    runTimeouts();

    expect(sent.map(({ type, payload }) => `${type} ${payload.page}`)).toEqual([
      "site_page.opened help",
      "site_page.left help",
      "site_page.opened about",
    ]);
  });

  it("opens a page again when the browser brings it back from its back-forward cache", () => {
    const { browser, sent } = browserAt();
    const visit = createPageVisit("about", "written", "settings", browser);

    visit.shown();
    visit.pageHide();
    visit.pageShow(true);

    expect(sent.map(({ type }) => type)).toEqual([
      "site_page.opened",
      "site_page.left",
      "site_page.opened",
    ]);
  });
  it("says a settings page is one, opening and leaving", () => {
    const { browser, sent, advance } = browserAt();
    const visit = createPageVisit("notifications", "settings", "settings", browser);

    visit.shown();
    advance(250);
    visit.pageHide();

    expect(sent).toEqual([
      {
        type: "site_page.opened",
        payload: { page: "notifications", kind: "settings", from: "settings" },
      },
      {
        type: "site_page.left",
        payload: { page: "notifications", kind: "settings", ms: 250, scrolled: 0.5 },
      },
    ]);
  });
});
