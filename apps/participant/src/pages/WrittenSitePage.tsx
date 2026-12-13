import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import Markdown from "react-markdown";
import { get } from "../api.ts";
import { BackBar } from "../components/BackBar.tsx";
import { createDwellTimer } from "../dwell.ts";
import { scrollDepth } from "../scroll-depth.ts";
import { track } from "../tracking.ts";

interface WrittenPage {
  key: string;
  title: string;
  text: string;
}

/** How far down the window they've seen, from 0 to 1. */
function windowDepth() {
  return scrollDepth(window.scrollY, window.innerHeight, document.documentElement.scrollHeight);
}

interface Visit {
  timer: ReturnType<typeof createDwellTimer>;
  ms: number;
  scrolled: number;
  leaving: ReturnType<typeof setTimeout> | null;
  left: boolean;
}

/** Starts timing a new opening of the page. */
function newVisit(): Visit {
  const timer = createDwellTimer();
  timer.setInView(true);
  timer.setTabVisible(document.visibilityState === "visible");
  return { timer, ms: 0, scrolled: windowDepth(), leaving: null, left: false };
}

/**
 * Records each opening of a page: `site_page.opened` when it shows, and `site_page.left` when they
 * leave it or close the tab, with the time it was on screen in front of them and the deepest they
 * scrolled. A page the browser brings back from its back-forward cache, after `pagehide` recorded
 * leaving it, is opened again. In development React mounts everything twice on purpose, which
 * isn't leaving, so leaving waits a moment to see whether the page comes straight back.
 */
function usePageVisit(page: string, from: string, shown: boolean) {
  const visit = useRef<Visit | null>(null);

  useEffect(() => {
    if (!shown) {
      return;
    }
    const open = () => {
      visit.current = newVisit();
      track({ type: "site_page.opened", payload: { page, kind: "written", from } });
    };
    if (visit.current === null) {
      open();
    }
    const pending = visit.current?.leaving;
    if (pending) {
      clearTimeout(pending);
      if (visit.current) visit.current.leaving = null;
    }

    const leave = () => {
      const current = visit.current;
      if (!current || current.left) {
        return;
      }
      current.left = true;
      current.ms += current.timer.setInView(false);
      track({
        type: "site_page.left",
        payload: { page, kind: "written", ms: current.ms, scrolled: current.scrolled },
      });
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted && visit.current?.left) {
        open();
      }
    };
    const onScroll = () => {
      if (visit.current) {
        visit.current.scrolled = Math.max(visit.current.scrolled, windowDepth());
      }
    };
    const onVisibility = () => {
      if (visit.current && !visit.current.left) {
        visit.current.ms += visit.current.timer.setTabVisible(
          document.visibilityState === "visible",
        );
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    // Ahead of tracking's own listeners, which send what's waiting as the page closes.
    document.addEventListener("visibilitychange", onVisibility, { capture: true });
    window.addEventListener("pagehide", leave, { capture: true });
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility, { capture: true });
      window.removeEventListener("pagehide", leave, { capture: true });
      window.removeEventListener("pageshow", onShow);
      if (visit.current) {
        visit.current.leaving = setTimeout(leave, 0);
      }
    };
  }, [page, from, shown]);
}

/**
 * A written page of the site, such as About or Help (ADR 129), as it is in their condition. It
 * looks like the rules: an arrow back with the page's name, and the text below.
 */
export function WrittenSitePage({ page, from }: { page: string; from: string }) {
  const written = useQuery({
    queryKey: ["site-page", page],
    queryFn: () => get<WrittenPage>(`/site/${page}`),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  usePageVisit(page, from, written.isSuccess);
  if (written.isPending) {
    return null;
  }
  return (
    <div className="mx-auto max-w-xl">
      <BackBar title={written.data?.title ?? "Not available"} />
      <article className="bg-white p-6 sm:rounded-lg sm:shadow-sm" data-testid="site-page">
        <div className="prose-page">
          {written.data ? (
            <Markdown>{written.data.text}</Markdown>
          ) : (
            <p>This page isn't available.</p>
          )}
        </div>
      </article>
    </div>
  );
}
