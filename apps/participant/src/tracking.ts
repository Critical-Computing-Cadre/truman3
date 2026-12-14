import { actionMeta } from "./api.ts";
import type { PageVisitEvent } from "./page-visit.ts";

const FLUSH_EVERY_MS = 5_000;
const HEARTBEAT_EVERY_MS = 15_000;
const MAX_BATCH = 200;

type ReportedEvent =
  | { type: "page.viewed"; payload: { page: string } }
  | {
      type: "ad.why_opened";
      /** For a post, the content its ad is on. */
      targetContentId?: string;
      payload: { ad: string; kind: "post" | "preroll" };
    }
  | { type: "decor.pressed"; payload: { key: string; label: string; page: string } }
  | PageVisitEvent
  | {
      type: "site_page.item_opened";
      payload: { page: string; item: string; position: number };
    }
  | {
      type: "site_page.action_pressed";
      payload: { page: string; item: string; action: number; label: string };
    }
  | {
      type: "search.result_opened";
      payload: {
        query: string;
        kind: "post" | "person" | "space";
        key: string;
        rank: number;
      };
    }
  | {
      type: "notifications.filtered";
      payload: { filter: "all" | "replies" | "reactions" | "follows" | "moderation" };
    }
  | { type: "session.heartbeat"; payload: { activeMs: number; page: string } }
  | {
      type: "content.viewed";
      targetContentId: string;
      payload: { dwellMs: number; surface: string };
    }
  | {
      type: "preroll.watched";
      targetContentId: string;
      payload: {
        ad: string;
        playedMs: number;
        seconds: number;
        skippedAt: number | null;
        completed: boolean;
        visited: boolean;
        soundOn: boolean;
        captionsOn?: boolean;
      };
    }
  | {
      type: "video.watched";
      targetContentId: string;
      payload: {
        playedMs: number;
        seconds: number;
        furthestSeconds: number;
        ended: number;
        plays: number;
        pauses: number;
        seeks: number;
        soundOn: boolean;
        captionsOn?: boolean;
        surface: string;
      };
    }
  // From Truman's app, around this site (ADR 66).
  | { type: "app.opened"; payload: { platform: "ios" | "android" } }
  | { type: "app.closed"; payload: { secondsOpen: number } }
  | { type: "push.permission"; payload: { granted: boolean; reason?: string } }
  | { type: "push.opened"; payload: { kind: "notification" | "message" } };

let openedFrom = "direct";

/** Notes which list someone is leaving for a post's page. A reload has no list, so it's direct. */
export function rememberOpenedFrom(surface: string) {
  openedFrom = surface;
}

/** Which list they came from, once. */
export function takeOpenedFrom() {
  const from = openedFrom;
  openedFrom = "direct";
  return from;
}

let queue: (ReportedEvent & ReturnType<typeof actionMeta>)[] = [];
let running = false;

/** Adds a timing report to send soon. */
export function track(event: ReportedEvent) {
  queue.push({ ...actionMeta(), ...event });
}

function flush() {
  if (queue.length === 0) {
    return;
  }
  const events = queue.slice(0, MAX_BATCH);
  queue = queue.slice(MAX_BATCH);

  // `keepalive` lets this finish even if the page is closing.
  fetch("/api/events", {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ events }),
  }).catch(() => {
    // Each report has its own ID, so trying again can't count anything twice.
    queue = [...events, ...queue];
  });
}

/** Starts sending reports, and counting active time. Only ever runs once. */
export function startTracking() {
  if (running) {
    return;
  }
  running = true;

  let lastBeat = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (document.visibilityState === "visible") {
      track({
        type: "session.heartbeat",
        payload: { activeMs: now - lastBeat, page: window.location.pathname },
      });
    }
    lastBeat = now;
  }, HEARTBEAT_EVERY_MS);

  setInterval(flush, FLUSH_EVERY_MS);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flush();
    }
  });
}

export const flushTracking = flush;
