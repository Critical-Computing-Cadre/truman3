import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { MAX_SEARCH_LENGTH, type SearchResponse } from "@truman3/core";
import { Avatar } from "@truman3/ui";
import { type FormEvent, useEffect, useState } from "react";
import { flowQuery, get } from "../api.ts";
import { PostCard } from "../components/PostCard.tsx";
import { newId } from "../ids.ts";
import { flushTracking, track } from "../tracking.ts";

type Tab = "top" | "posts" | "people" | "spaces";

const TABS: { key: Tab; label: string }[] = [
  { key: "top", label: "Top" },
  { key: "posts", label: "Posts" },
  { key: "people", label: "People" },
  { key: "spaces", label: "Communities" },
];

/** What a search finds, among what this participant could already see. */
export function SearchPage() {
  const { q, tab: asked, s } = useSearch({ from: "/gate/search" });
  const navigate = useNavigate();
  const flow = useQuery(flowQuery);
  const spacesOn = flow.data?.features.spaces ?? false;
  const tabs = TABS.filter(({ key }) => key !== "spaces" || spacesOn);
  const tab: Tab = tabs.some(({ key }) => key === asked) ? asked : "top";
  const [words, setWords] = useState(q);
  const [shownQ, setShownQ] = useState(q);
  // Back and forward change the URL, and the box follows it.
  if (shownQ !== q) {
    setShownQ(q);
    setWords(q);
  }

  // Each search is recorded by the API once, so a result stays as it was instead of being fetched
  // again when the window is focused.
  // A direct visit has no id yet, so one is made and put in the address.
  useEffect(() => {
    if (q !== "" && s === "") {
      void navigate({
        to: "/search",
        search: { q, tab: asked, s: newId() },
        replace: true,
      });
    }
  }, [q, s, asked, navigate]);
  // The API records each submission once by its id, so refetching this (after a like, say) is safe.
  const results = useQuery({
    queryKey: ["search", q, tab, s],
    queryFn: () =>
      get<SearchResponse>(
        `/search?q=${encodeURIComponent(q)}&tab=${tab}&s=${encodeURIComponent(s)}`,
      ),
    enabled: q !== "" && s !== "" && flow.data?.features.search === true,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  // Recent searches are shown whenever the box is empty, including after clearing it.
  const empty = words.trim() === "";
  const recent = useQuery({
    queryKey: ["search", "recent"],
    queryFn: () => get<{ queries: string[] }>("/search/recent"),
    enabled: empty && flow.data?.features.search === true,
    staleTime: 0,
  });

  const go = (nextQ: string, nextTab: Tab) =>
    navigate({ to: "/search", search: { q: nextQ, tab: nextTab, s: newId() } });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = words.trim();
    if (trimmed) {
      void go(trimmed, tab);
    }
  };
  /** Rank counts from 1 within the list the result is in. */
  const opened = (kind: "post" | "person" | "space", key: string, rank: number) => {
    track({ type: "search.result_opened", payload: { query: q, kind, key, rank } });
    // Sent now, since opening a result is the point someone leaves the page.
    flushTracking();
  };

  const data = results.data;
  const posts = data?.posts ?? [];
  const people = data?.people ?? [];
  const spaces = data?.spaces ?? [];
  const nothing = data !== undefined && !posts.length && !people.length && !spaces.length;
  const show = (kind: Tab) => tab === "top" || tab === kind;

  return (
    <div className="mx-auto max-w-xl space-y-3 sm:space-y-4">
      <form onSubmit={submit} className="p-3 sm:p-0">
        <input
          type="search"
          aria-label="Search words"
          placeholder="Search"
          value={words}
          maxLength={MAX_SEARCH_LENGTH}
          onChange={(event) => setWords(event.target.value)}
          className="w-full rounded-full border border-stone-200 bg-white px-4 py-2 text-sm shadow-sm outline-none placeholder:text-stone-500"
        />
      </form>
      {empty ? (
        <section aria-label="Recent searches" className="space-y-1 px-3 sm:px-0">
          {recent.data && recent.data.queries.length > 0 && (
            <>
              <h2 className="text-sm font-semibold text-stone-500">Recent searches</h2>
              <ul>
                {recent.data.queries.map((query) => (
                  <li key={query}>
                    <Link
                      to="/search"
                      search={{ q: query, tab: "top", s: newId() }}
                      className="block py-1.5 underline-offset-2 hover:underline"
                    >
                      {query}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      ) : (
        <>
          <div role="tablist" aria-label="What to search" className="flex gap-1 px-3 sm:px-0">
            {tabs.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => go(q, key)}
                className={`rounded-full px-3 py-1 text-sm ${
                  tab === key ? "bg-stone-900 text-white" : "bg-white text-stone-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {nothing && <p className="p-6 text-center text-stone-500">No results for "{q}"</p>}
          {results.isError && (
            <p className="p-6 text-center text-stone-500">Search isn't working right now.</p>
          )}
          {show("people") && people.length > 0 && (
            <section aria-label="People" className="space-y-2 rounded-lg bg-white p-3 shadow-sm">
              {tab === "top" && <h2 className="text-sm font-semibold text-stone-500">People</h2>}
              <ul className="space-y-3">
                {people.map(({ username, name, pictureUrl, badge, bio }, index) => (
                  <li key={username} className="flex items-center gap-2">
                    <Avatar seed={username} url={pictureUrl} size="h-9 w-9" />
                    <div className="min-w-0 flex-1 text-sm">
                      <Link
                        to="/u/$username"
                        params={{ username }}
                        onClick={() => opened("person", username, index + 1)}
                        className="block truncate font-medium underline-offset-2 hover:underline"
                      >
                        {name}
                      </Link>
                      <p className="truncate text-xs text-stone-500">
                        {badge ? `${badge} · ` : ""}@{username}
                      </p>
                      {bio && <p className="truncate text-xs text-stone-500">{bio}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {spacesOn && show("spaces") && spaces.length > 0 && (
            <section
              aria-label="Communities"
              className="space-y-2 rounded-lg bg-white p-3 shadow-sm"
            >
              {tab === "top" && (
                <h2 className="text-sm font-semibold text-stone-500">Communities</h2>
              )}
              <ul className="space-y-3">
                {spaces.map(({ key, name, description }, index) => (
                  <li key={key} className="text-sm">
                    <Link
                      to="/spaces/$key"
                      params={{ key }}
                      onClick={() => opened("space", key, index + 1)}
                      className="block truncate font-medium underline-offset-2 hover:underline"
                    >
                      {name}
                    </Link>
                    {description && (
                      <p className="truncate text-xs text-stone-500">{description}</p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {show("posts") &&
            posts.map((item, index) => (
              <PostCard
                key={item.repostedBy?.id ?? item.id}
                post={item}
                surface="search"
                onOpen={() => opened("post", item.id, index + 1)}
              />
            ))}
        </>
      )}
    </div>
  );
}
