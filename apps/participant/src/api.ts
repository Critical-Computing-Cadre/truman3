import type { FeatureSet, LayoutKey, Setting } from "@truman3/core";
import type { CommunityVote } from "@truman3/ui";
import { newId } from "./ids.ts";

export class ApiError extends Error {
  readonly status: number;
  /** What the server sent with the refusal, for the few callers that read more than its message. */
  readonly body: Record<string, unknown>;

  constructor(status: number, message: string, body: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Every action carries these, so retries count once and timing can be analyzed. */
export function actionMeta() {
  return { clientEventId: newId(), occurredAt: new Date().toISOString() };
}

async function parse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      (body as { error?: string }).error ?? "Something went wrong.",
      body as Record<string, unknown>,
    );
  }
  return body as T;
}

export async function get<T>(path: string): Promise<T> {
  return parse<T>(await fetch(`/api${path}`));
}

export async function post<T>(path: string, body: object = {}): Promise<T> {
  return parse<T>(
    await fetch(`/api${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...actionMeta(), ...body }),
    }),
  );
}

/** Sets something that has one value, such as a setting. The answer has nothing in it. */
export async function put(path: string, body: object): Promise<void> {
  await parse<unknown>(
    await fetch(`/api${path}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

/** For anything that includes a file. */
export async function postForm<T>(
  path: string,
  fields: Record<string, string | string[] | File | File[]>,
): Promise<T> {
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...actionMeta(), ...fields })) {
    for (const each of Array.isArray(value) ? value : [value]) {
      form.append(key, each);
    }
  }
  return parse<T>(await fetch(`/api${path}`, { method: "POST", body: form }));
}

export interface PrerollAd {
  id: string;
  url: string;
  posterUrl: string | null;
  advertiser: string;
  label: string;
  link: string | null;
  seconds: number | null;
  /** The ad's own "Why am I seeing this ad?" text, or null to use the page's. */
  why: string | null;
}

export interface FlowState {
  step: "consent" | "account" | "page" | "feed" | "exit" | "done";
  position: number;
  pageText: string | null;
  canFinish: boolean;
  platformStyle: "photo" | "text" | "mixed";
  commentBox: "open" | "onReply";
  theme: "light" | "dark" | "device";
  accent: string | null;
  /** `pages` is the written page each added item opens, by its label. */
  decor: { hide: string[]; add: string[]; pages: Record<string, string> };
  sureButton: "goBack" | "postAnyway";
  /** How videos that play by themselves get their sound (ADR 95). */
  videoSound: "tap" | "askFirst";
  /** Ads before videos in their condition (ADR 97), or null where there are none. */
  prerolls: {
    every: number;
    skipAfter: number | "never";
    ads: PrerollAd[];
  } | null;
  layout: LayoutKey;
  features: FeatureSet;
  maxPostLength: number | null;
  feedTabs: { home: string; following: string; startOnFollowing: boolean };
  canJoinSpaces: boolean;
  canSort: boolean;
  canSortComments: boolean;
  /** In a shared world that hasn't started: who's joined, and when it starts at the latest. */
  waiting?: { joined: number; size: number; startsBy: string };
  /** Their world is paused for a moment, so the site waits. */
  paused?: boolean;
  /** Whether others share their world, so the page listens for what they do. */
  shared: boolean;
  site: {
    name: string;
    logoUrl: string | null;
    faviconUrl: string | null;
    hasRules: boolean;
    hasTerms: boolean;
    hasPrivacy: boolean;
    /**
     * Every page they can open: written ones, such as About and Help, settings pages, such as
     * Notifications, and preview pages, such as Marketplace. Null when the study doesn't have site
     * pages on, where hasTerms and hasPrivacy say all.
     */
    pages: { key: string; title: string; kind: "written" | "settings" | "preview" }[] | null;
    /**
     * The preview pages this version has that are hidden in their condition, whose controls aren't
     * drawn. A preview page in neither list is one the version has no file for, as in a version
     * saved before preview pages, whose control still says it isn't available.
     */
    hiddenPages: string[];
    /**
     * Whether Video and Short video draw a post's ad label: only in a version saved since ads could
     * explain themselves (ADR 132). False without site pages.
     */
    adLabels: boolean;
    /** What the page for votes and residents is called, where the civic door is on (ADR 122). */
    community: string | null;
  };
}

export interface Me {
  username: string;
  name: string;
  bio: string;
  location: string;
  pictureUrl: string | null;
  bannerUrl: string | null;
  siteName: string;
  unreadNotifications: number;
  unreadMessages: number;
}

/** How much of the study's platform choices the feed needs, shared like the viewer's details. */
export const flowQuery = { queryKey: ["flow"], queryFn: () => get<FlowState>("/me/flow") };

/** A written page of the site, such as About (ADR 129). */
export interface WrittenPage {
  kind: "written";
  key: string;
  title: string;
  text: string;
}

/** A settings page, such as Notifications, with what they've chosen on it, or the defaults. */
export interface SettingsSitePageData {
  kind: "settings";
  key: string;
  title: string;
  groups: { title: string | null; settings: Setting[] }[];
  values: Record<string, boolean | string>;
}

/**
 * A preview page, such as Marketplace: a banner, sample items in the page's look, and buttons on an
 * item's view that say it isn't open yet. An item's `id` is its ref, which events about it name.
 */
export interface PreviewSitePageData {
  kind: "preview";
  key: string;
  title: string;
  look: "cards" | "thumbnails" | "list";
  banner: string | null;
  /** One or two button labels on an item's view. */
  actions: string[];
  /** What pressing a button says. */
  notice: string;
  items: {
    id: string;
    title: string;
    subtitle: string | null;
    /** The price on a card, the length on a thumbnail, the date on a list line. */
    badge: string | null;
    pictureUrl: string | null;
    /** Shown on a tile without a picture. */
    emoji: string | null;
    detail: string | null;
    /** The seller or creator, or null for no one. */
    by: { username: string; name: string; pictureUrl: string | null } | null;
  }[];
}

/** A page at /site/{page}. Not there (a 404) for a page their condition doesn't have. */
export const sitePageQuery = (page: string) => ({
  queryKey: ["site-page", page],
  queryFn: () => get<WrittenPage | SettingsSitePageData | PreviewSitePageData>(`/site/${page}`),
  // A page doesn't change while they're in the study. A settings page's values are kept up to
  // date here as they change them.
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
});

/** Shared, so everything showing the viewer's details uses one copy and one request. */
export const meQuery = { queryKey: ["me"], queryFn: () => get<Me>("/me") };

export interface EntryInfo {
  siteName: string;
  logoUrl: string | null;
  idLabel: string;
  idParam: string;
}

export interface NotificationItem {
  key: string;
  type:
    | "read"
    | "like"
    | "reply"
    | "remove"
    | "warn"
    | "label"
    | "answer"
    | "ban"
    | "approve"
    | "uphold"
    | "restore"
    | "repost"
    | "follow"
    | "tag"
    | "vote";
  actors: { username: string; name: string; pictureUrl: string | null }[];
  targetKind: "post" | "comment" | "story" | "person" | "vote";
  targetName: string;
  targetIsTheirs: boolean;
  postId: string | null;
  commentId: string | null;
  targetBody: string;
  targetImageUrl: string | null;
  replyBody: string | null;
  reason: string | null;
  /** For an answer to an appeal, whether the appeal was of a removal or a label. */
  appealOf?: "removal" | "label";
  at: string;
  unread: boolean;
}

/** A post or comment that went up, or a rule asking if they're sure before it does. */
export type Written =
  | { id: string; confirm?: undefined }
  | { id?: undefined; confirm: { rule: string; message: string; by: string } };

/** The Community page: residents, and the votes and motions open to this person (ADR 122). */
export interface CommunityView {
  name: string;
  residents: { username: string; name: string }[];
  votes: CommunityVote[];
  motions: { id: string; title: string }[];
}

/** Everything on the Community page, kept fresh, for the page and the feed's banner. */
export const communityQuery = {
  queryKey: ["community"],
  queryFn: () => get<CommunityView>("/community"),
};
