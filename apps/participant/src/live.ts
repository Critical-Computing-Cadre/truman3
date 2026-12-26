import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

/**
 * Live updates in a shared world (ADR 68). The API says when something new is there, and the page
 * fetches it as usual. A post or comment page, a profile, or a community refreshes at once. The
 * home and following feeds don't, so they don't move under someone's thumb: they show a "New
 * posts" button instead, as real sites do. A moderator's removal is the exception, and refreshes
 * them too.
 */

let newPosts = false;
const watchers = new Set<() => void>();
function setNewPosts(value: boolean) {
  if (newPosts !== value) {
    newPosts = value;
    for (const watcher of watchers) {
      watcher();
    }
  }
}

/** Whether there are new posts the home feed isn't showing, and a way to say it's caught up. */
export function useNewPosts() {
  const value = useSyncExternalStore(
    (watcher) => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    () => newPosts,
  );
  return [value, caughtUp] as const;
}

/** The home feed has been fetched again, so it has what's new. */
function caughtUp() {
  setNewPosts(false);
}

/** The home and following feeds, which wait to be asked. */
const WAITS = new Set(["home", "following"]);

function refresh(client: QueryClient, kind: string, data: string) {
  if (kind === "feed") {
    const { posts, removed } = JSON.parse(data) as { posts: boolean; removed?: true };
    // What a moderator took down leaves every page at once, the home feed too.
    client.invalidateQueries({
      predicate: ({ queryKey }) =>
        queryKey[0] === "feed" && (removed || !WAITS.has(String(queryKey[1]))),
    });
    if (posts) {
      setNewPosts(true);
    }
  } else {
    client.invalidateQueries({ queryKey: ["me"] });
    client.invalidateQueries({ queryKey: [kind] });
  }
}

const KINDS = ["feed", "notifications", "messages"];

/**
 * Connects, and passes on what the API says. The browser reconnects by itself if the connection
 * drops. When a newer page of theirs has taken this one's place (ADR 136), it waits until it's
 * looked at again, so that two pages don't keep closing each other. By then what it shows is old,
 * and it's fetched again as on any page someone comes back to. Returns a way to stop.
 */
export function stayConnected(
  open: () => EventTarget & { close: () => void },
  tab: { visible: () => boolean; onChange: (run: () => void) => () => void },
  tell: (kind: string, data: string) => void,
) {
  let source: ReturnType<typeof open> | null = null;
  const disconnect = () => {
    source?.close();
    source = null;
  };
  const connect = () => {
    const mine = open();
    source = mine;
    for (const kind of KINDS) {
      mine.addEventListener(kind, (event) => {
        if (source === mine) {
          tell(kind, (event as MessageEvent<string>).data);
        }
      });
    }
    mine.addEventListener("replaced", disconnect);
  };
  connect();
  const stopWatching = tab.onChange(() => {
    if (tab.visible() && !source) {
      connect();
    }
  });
  return () => {
    stopWatching();
    disconnect();
  };
}

/** Listens while someone's in a shared world. */
export function useLive(shared: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!shared || typeof EventSource === "undefined") {
      return;
    }
    return stayConnected(
      () => new EventSource("/api/live"),
      {
        visible: () => document.visibilityState === "visible",
        onChange: (run) => {
          document.addEventListener("visibilitychange", run);
          return () => document.removeEventListener("visibilitychange", run);
        },
      },
      (kind, data) => refresh(client, kind, data),
    );
  }, [shared, client]);
}
