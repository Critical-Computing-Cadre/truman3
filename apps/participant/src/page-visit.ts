import { createDwellTimer } from "./dwell.ts";

/**
 * A written page, such as About, a settings page of switches and choices, or a preview page, such
 * as Marketplace.
 */
export type SitePageKind = "written" | "settings" | "preview";

export type PageVisitEvent =
  | { type: "site_page.opened"; payload: { page: string; kind: SitePageKind; from: string } }
  | {
      type: "site_page.left";
      payload: { page: string; kind: SitePageKind; ms: number; scrolled: number };
    };

/** What a visit needs from the browser, passed in so tests can stand in for it. */
export interface PageVisitBrowser {
  send: (event: PageVisitEvent) => void;
  now: () => number;
  /** Whether the tab is in front. */
  tabVisible: () => boolean;
  /** How far down the window they've seen, from 0 to 1. */
  depth: () => number;
  /** Runs something a moment later, and returns a way to cancel it. */
  later: (run: () => void) => () => void;
}

interface Opening {
  timer: ReturnType<typeof createDwellTimer>;
  ms: number;
  scrolled: number;
  left: boolean;
}

/** A page whose leaving is waiting to see whether React shows it again straight away. */
let waiting: { owner: object; leave: () => void; cancel: () => void } | null = null;

/** Sends the leaving that's waiting now, so it comes before the next page's opening. */
function leaveNow() {
  const pending = waiting;
  waiting = null;
  if (pending) {
    pending.cancel();
    pending.leave();
  }
}

/**
 * Records each opening of a site page, written or settings: `site_page.opened` when it shows, and `site_page.left`
 * when they leave it or close the tab, with the time it was on screen in front of them (time with
 * the tab hidden doesn't count) and the deepest they scrolled. A page the browser brings back from
 * its back-forward cache, after `pagehide` recorded leaving it, is opened again.
 *
 * In development React shows everything twice on purpose, which isn't leaving, so `hidden` waits a
 * moment to see whether the page comes straight back. Another page showing in that moment sends the
 * leaving first, so a page is always left before the next one opens.
 */
export function createPageVisit(
  page: string,
  kind: SitePageKind,
  from: string,
  browser: PageVisitBrowser,
) {
  const owner = {};
  let opening: Opening | null = null;

  const open = () => {
    leaveNow();
    const timer = createDwellTimer(browser.now);
    timer.setInView(true);
    timer.setTabVisible(browser.tabVisible());
    opening = { timer, ms: 0, scrolled: browser.depth(), left: false };
    browser.send({ type: "site_page.opened", payload: { page, kind, from } });
  };

  const leave = () => {
    if (!opening || opening.left) {
      return;
    }
    opening.left = true;
    opening.ms += opening.timer.setInView(false);
    browser.send({
      type: "site_page.left",
      payload: { page, kind, ms: opening.ms, scrolled: opening.scrolled },
    });
  };

  return {
    /** The page is on screen: opens it, unless React is only showing it again. */
    shown() {
      if (waiting?.owner === owner) {
        waiting.cancel();
        waiting = null;
      }
      if (opening === null) {
        open();
      }
    },
    /** The page went away. */
    hidden() {
      leaveNow();
      const cancel = browser.later(() => {
        if (waiting?.owner === owner) {
          waiting = null;
        }
        leave();
      });
      waiting = { owner, leave, cancel };
    },
    /** The tab went to the back or came to the front. */
    tabChanged(visible: boolean) {
      if (opening && !opening.left) {
        opening.ms += opening.timer.setTabVisible(visible);
      }
    },
    scrolled() {
      if (opening) {
        opening.scrolled = Math.max(opening.scrolled, browser.depth());
      }
    },
    /** The browser is leaving the page, perhaps keeping it in its back-forward cache. */
    pageHide: leave,
    /** The browser showed the page again, perhaps from its back-forward cache. */
    pageShow(persisted: boolean) {
      if (persisted && opening?.left) {
        open();
      }
    },
  };
}
