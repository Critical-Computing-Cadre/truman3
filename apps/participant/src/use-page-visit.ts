import { useEffect, useRef } from "react";
import { createPageVisit, type PageVisitBrowser, type SitePageKind } from "./page-visit.ts";
import { scrollDepth } from "./scroll-depth.ts";
import { track } from "./tracking.ts";

/** How far down the window they've seen, from 0 to 1. */
function windowDepth() {
  return scrollDepth(window.scrollY, window.innerHeight, document.documentElement.scrollHeight);
}

const browser: PageVisitBrowser = {
  send: track,
  now: Date.now,
  tabVisible: () => document.visibilityState === "visible",
  depth: windowDepth,
  later: (run) => {
    const timeout = setTimeout(run, 0);
    return () => clearTimeout(timeout);
  },
};

/**
 * Records opening and leaving a site page, written, settings or preview, while it's shown (see
 * `createPageVisit`).
 */
export function usePageVisit(page: string, kind: SitePageKind, from: string, shown: boolean) {
  const visit = useRef<ReturnType<typeof createPageVisit> | null>(null);

  useEffect(() => {
    if (!shown) {
      return;
    }
    visit.current ??= createPageVisit(page, kind, from, browser);
    const current = visit.current;
    current.shown();

    const onScroll = () => current.scrolled();
    const onVisibility = () => current.tabChanged(document.visibilityState === "visible");
    const onHide = () => current.pageHide();
    const onShow = (event: PageTransitionEvent) => current.pageShow(event.persisted);
    window.addEventListener("scroll", onScroll, { passive: true });
    // Ahead of tracking's own listeners, which send what's waiting as the page closes.
    document.addEventListener("visibilitychange", onVisibility, { capture: true });
    window.addEventListener("pagehide", onHide, { capture: true });
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility, { capture: true });
      window.removeEventListener("pagehide", onHide, { capture: true });
      window.removeEventListener("pageshow", onShow);
      current.hidden();
    };
  }, [page, kind, from, shown]);
}
