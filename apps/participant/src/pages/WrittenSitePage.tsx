import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import Markdown from "react-markdown";
import { get } from "../api.ts";
import { BackBar } from "../components/BackBar.tsx";
import { createPageVisit, type PageVisitBrowser } from "../page-visit.ts";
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

/** Records opening and leaving the page while it's shown (see `createPageVisit`). */
function usePageVisit(page: string, from: string, shown: boolean) {
  const visit = useRef<ReturnType<typeof createPageVisit> | null>(null);

  useEffect(() => {
    if (!shown) {
      return;
    }
    visit.current ??= createPageVisit(page, from, browser);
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
