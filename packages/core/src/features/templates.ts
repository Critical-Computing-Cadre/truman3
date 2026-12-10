import { FEATURE_KEYS, type FeatureSet } from "./catalog.ts";

/**
 * How posts and the page around them are arranged. A layout's look can't change once a study has
 * launched with it, so changing one means adding a new name, such as `classic-2` (ADR 18).
 */
export const LAYOUT_KEYS = [
  "classic",
  "forum",
  "short-posts",
  "photo",
  "short-video",
  "video",
  // A streaming site. "live" here is the kind of site, not live updates (ADR 68).
  "live",
] as const;

export type LayoutKey = (typeof LAYOUT_KEYS)[number];

/**
 * The main color each layout comes with, which a study can change (ADR 76). The stylesheet that
 * draws them (packages/ui/src/skins.css) has the same four, and a test keeps the two in step.
 */
/**
 * Whether a layout is light or dark until a study says. A photo app and a microblog are the two
 * most people use in the dark, and it's one more way the four don't look alike (ADR 76).
 */
export const LAYOUT_THEMES: Record<LayoutKey, "light" | "dark"> = {
  classic: "light",
  photo: "dark",
  "short-posts": "dark",
  forum: "light",
  // Videos are watched in the dark on the apps this looks like, with nothing around them.
  "short-video": "dark",
  video: "light",
  // Streams are watched in the dark too.
  live: "dark",
};

export const LAYOUT_ACCENTS: Record<LayoutKey, string> = {
  classic: "#1f5fcf",
  photo: "#d02a6a",
  "short-posts": "#0a7d85",
  forum: "#c9470a",
  "short-video": "#6d28d9",
  video: "#047857",
  live: "#0369a1",
};

export interface TemplateDefinition {
  name: string;
  description: string;
  /**
   * How it looks and how people get around it, for someone choosing one. It says nothing about which
   * studies suit it, which is the researcher's call.
   */
  about: string;
  layout: LayoutKey;
  features: FeatureSet;
  /** What a study starting from this template begins with, which it can then change. */
  feed?: { ranker: "top" | "new"; commentOrder: "top" | "new" };
}

const allFeatures = Object.fromEntries(FEATURE_KEYS.map((key) => [key, true])) as FeatureSet;
const noFeatures = Object.fromEntries(FEATURE_KEYS.map((key) => [key, false])) as FeatureSet;

/** Starting points. A study copies one, and can then change anything about it. */
export const TEMPLATES = {
  classic: {
    name: "Classic",
    description: "Truman's original platform: a feed of posts with comments open below each.",
    about:
      "Looks like a community feed, such as Facebook or LinkedIn. Posts sit on cards in one column, with the person's name and picture at the top, a count of likes, and a row of buttons across the bottom. Comments are open under each post, so people read and reply without leaving the feed. A bar across the top leads to notifications and their profile.",
    layout: "classic",
    features: {
      ...allFeatures,
      // Off unless a study turns it on, so studies that launched before it look the same.
      messages: false,
      search: false,
      push: false,
      threads: false,
      votes: false,
      galleries: false,
      spaces: false,
      postPages: false,
      titles: false,
      karma: false,
      links: false,
      pinning: false,
      locking: false,
      spoilers: false,
      adultTags: false,
      polls: false,
      flair: false,
      crossposting: false,
      removal: false,
      warnings: false,
      flagAnswers: false,
      reportAnswers: false,
      bans: false,
      autoRules: false,
      appeals: false,
      followingFeed: false,
      followCounts: false,
      reposts: false,
      quotes: false,
      badges: false,
      modLog: false,
      saving: false,
      hiding: false,
      sharing: false,
      contextNotes: false,
      hashtags: false,
      mentions: false,
      trending: false,
      whoToFollow: false,
      viewCounts: false,
      muting: false,
      stories: false,
      threadMuting: false,
      labels: false,
      profileGrid: false,
      exploreGrid: false,
      highlights: false,
      closeFriends: false,
      // Off, though Facebook has them, so a Classic study already running doesn't change.
      places: false,
      photoTags: false,
      ads: false,
    },
  },
  forum: {
    name: "Forum",
    description:
      "Communities with votes and points, where comments are threads on each post's own page.",
    about:
      "Looks like a discussion site, such as Reddit. Each post names its community, has a title, and has votes beside it. People open a post to read its comments, which nest as threads. Communities have their own pages, with a banner, rules, and moderators, and people choose which to join.",
    layout: "forum",
    features: {
      ...allFeatures,
      // Off unless a study turns it on, so studies that launched before it look the same.
      messages: false,
      search: false,
      push: false,
      likes: false,
      following: false,
      adultTags: false,
      // Kept for a study about appealing, and off otherwise, so a removal doesn't invite one.
      appeals: false,
      followingFeed: false,
      followCounts: false,
      reposts: false,
      quotes: false,
      badges: false,
      contextNotes: false,
      hashtags: false,
      mentions: false,
      trending: false,
      whoToFollow: false,
      viewCounts: false,
      muting: false,
      stories: false,
      threadMuting: false,
      labels: false,
      profileGrid: false,
      exploreGrid: false,
      highlights: false,
      closeFriends: false,
      places: false,
      photoTags: false,
    },
    feed: { ranker: "top", commentOrder: "top" },
  },
  shortPosts: {
    name: "Short posts",
    description:
      "Short posts from people you follow, with reposts and quotes, and replies on each post's own page.",
    about:
      "Looks like a microblog, such as Bluesky or X. A menu of icons down the left, a narrow column of short posts, and small icons with counts under each. People pass posts along or quote them, and a profile has a banner. Replies are on each post's own page.",
    layout: "short-posts",
    features: {
      ...allFeatures,
      // Off unless a study turns it on, so studies that launched before it look the same.
      messages: false,
      search: false,
      push: false,
      votes: false,
      titles: false,
      karma: false,
      spaces: false,
      flair: false,
      crossposting: false,
      adultTags: false,
      appeals: false,
      modLog: false,
      stories: false,
      profileGrid: false,
      exploreGrid: false,
      highlights: false,
      closeFriends: false,
      places: false,
      photoTags: false,
    },
    feed: { ranker: "new", commentOrder: "top" },
  },
  photo: {
    name: "Photo",
    description:
      "Square photos from people you follow, stories across the top, and a profile that's a grid of photos.",
    about:
      "Looks like a photo app in a browser, such as Instagram. Square photos fill the column, with icons under each, who liked it, and the caption. Stories run across the top and open full screen. A profile is a grid of photos, and Explore is a grid of photos from people someone doesn't follow.",
    layout: "photo",
    features: {
      ...allFeatures,
      // Off unless a study turns it on, so studies that launched before it look the same.
      messages: false,
      search: false,
      push: false,
      votes: false,
      titles: false,
      karma: false,
      spaces: false,
      flair: false,
      crossposting: false,
      adultTags: false,
      appeals: false,
      modLog: false,
      quotes: false,
      threadMuting: false,
      labels: false,
      followingFeed: false,
      links: false,
      polls: false,
      contextNotes: false,
      trending: false,
      viewCounts: false,
    },
    feed: { ranker: "new", commentOrder: "top" },
  },
  shortVideo: {
    name: "Short video",
    description:
      "One short video at a time, filling the screen, with a swipe for the next. Comments open over the video.",
    about:
      "Looks like a short-video app, such as TikTok or Reels. One video fills the screen and plays by itself, and swiping up goes to the next. The author, like, comments, save, and share run down the right side, with what the post says along the bottom. Comments slide up over the video, which keeps playing. Sound starts off, and one tap turns it on. A profile is a grid of videos.",
    layout: "short-video",
    features: {
      ...allFeatures,
      // Off unless a study turns it on, so studies that launched before it look the same.
      messages: false,
      search: false,
      push: false,
      votes: false,
      titles: false,
      karma: false,
      spaces: false,
      flair: false,
      crossposting: false,
      adultTags: false,
      appeals: false,
      modLog: false,
      quotes: false,
      reposts: false,
      threadMuting: false,
      labels: false,
      galleries: false,
      links: false,
      polls: false,
      contextNotes: false,
      trending: false,
      whoToFollow: false,
      stories: false,
      highlights: false,
      closeFriends: false,
      places: false,
      photoTags: false,
      postPages: false,
      pinning: false,
      locking: false,
      spoilers: false,
      flagAnswers: false,
      reportAnswers: false,
      warnings: false,
      removal: false,
      bans: false,
      autoRules: false,
    },
    feed: { ranker: "new", commentOrder: "top" },
  },
  videoPlatform: {
    name: "Video platform",
    description:
      "A grid of videos, each opening on its own page with Up next beside it and comments under it.",
    about:
      "Looks like a video site, such as YouTube. Home is a grid of thumbnails, each with a title, the channel, views, and how long ago. A video opens on its own page, with the player, the title, the channel and a Subscribe button, likes, a description, and comments. Up next runs down the side, and the next video plays by itself when one ends, unless they turn that off. A channel's page has its videos.",
    layout: "video",
    features: {
      ...allFeatures,
      // Off unless a study turns it on, so studies that launched before it look the same.
      messages: false,
      search: false,
      push: false,
      votes: false,
      karma: false,
      spaces: false,
      flair: false,
      crossposting: false,
      adultTags: false,
      appeals: false,
      modLog: false,
      quotes: false,
      reposts: false,
      threadMuting: false,
      labels: false,
      galleries: false,
      links: false,
      polls: false,
      contextNotes: false,
      trending: false,
      whoToFollow: false,
      stories: false,
      highlights: false,
      closeFriends: false,
      places: false,
      photoTags: false,
      exploreGrid: false,
      pinning: false,
      locking: false,
      spoilers: false,
      flagAnswers: false,
      reportAnswers: false,
      warnings: false,
      removal: false,
      bans: false,
      autoRules: false,
    },
    feed: { ranker: "top", commentOrder: "top" },
  },
  liveStream: {
    name: "Live stream",
    description:
      "Channels, some live and some offline. A live one opens on its stream, which plays as it happens.",
    about:
      "Looks like a streaming site, such as Twitch. Home lists channels, the live ones first, each with a picture of the stream, its title, its category, and how many are watching. A channel opens on its stream, which can't be paused or dragged back, with the channel's name and a Follow button. A channel that isn't live says so. There's no feed of posts. A stream is a video the research team uploads, and they decide which is on at each visit.",
    layout: "live",
    features: {
      ...noFeatures,
      // A stream has a title, as these sites give them.
      titles: true,
      following: true,
      followCounts: true,
      badges: true,
      viewCounts: true,
      decor: true,
      flagging: true,
      blocking: true,
      reporting: true,
      notifications: true,
    },
    feed: { ranker: "new", commentOrder: "new" },
  },
} as const satisfies Record<string, TemplateDefinition>;

export type TemplateKey = keyof typeof TEMPLATES;

export const TEMPLATE_KEYS = Object.keys(TEMPLATES) as [TemplateKey, ...TemplateKey[]];

export const DEFAULT_TEMPLATE: TemplateKey = "classic";
