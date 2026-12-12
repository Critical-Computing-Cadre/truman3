import { DECOR_ITEMS } from "./features/decor.ts";
import type { LayoutKey } from "./features/templates.ts";
import type { StudySettings } from "./study/definition.ts";
import { featuresFor, layoutFor } from "./study/platform.ts";

/**
 * Written site pages: what About, Help, Press, Careers and the rest open on a simulated site,
 * instead of a notice that says they aren't available. A page is a markdown file in the study's
 * `site-pages/` folder, with the catalog's default wording where the study has not written its own.
 */
export const WRITTEN_PAGE_KEYS = [
  "about",
  "help",
  "press",
  "careers",
  "blog",
  "developers",
  "accessibility",
  "advertising",
  "ad-choices",
  "cookies",
  "safety",
  "creators",
  "terms",
  "privacy",
] as const;

export type WrittenPageKey = (typeof WRITTEN_PAGE_KEYS)[number];

export interface SitePageFile {
  title: string | null;
  hide: boolean;
  text: string;
}

/** The pages every kind of site has, whether or not one of its controls opens them. */
const EVERY_LAYOUT: readonly WrittenPageKey[] = ["about", "help", "terms", "privacy"];

/** Every page a control in this kind of site opens, plus the ones every site has. */
export function writtenPagesFor(layout: LayoutKey): WrittenPageKey[] {
  const named = new Set<WrittenPageKey>(EVERY_LAYOUT);
  for (const item of DECOR_ITEMS[layout]) {
    if (item.page) named.add(item.page);
  }
  return WRITTEN_PAGE_KEYS.filter((key) => named.has(key));
}

type Page = { title: string; text: string };

/** About and Help, worded for each kind of site. */
const ABOUT: Record<LayoutKey, string> = {
  classic:
    "{site} helps people stay in touch with the people they know. Post what you are up to, see what friends and family have been doing, and talk about it.\n\nWe are a small team, and we like hearing from you.",
  photo:
    "{site} is a place for pictures. Post a moment from your day, look through what other people have posted, and tell them what you think of it.\n\nWe started {site} because we like looking at the world through other people's eyes.",
  "short-posts":
    "{site} is for short posts. Say what is on your mind in a few words, read what others are saying right now, and join in.\n\nWhat is happening is what {site} is about.",
  forum:
    "{site} is a set of communities. Each one is about something, from the serious to the silly, and is run by the people in it.\n\nFind a community you like, read what it is talking about, and add your voice.",
  live: "{site} is where people go live. Watch someone play, make, or talk in real time, and chat with everyone else who is watching.\n\nThe best part of {site} is the chat.",
  "short-video":
    "{site} is for short videos. Watch a quick clip, find another one you like, and make your own.\n\nWe are here for the funny, the clever and the odd.",
  video:
    "{site} is a place to watch videos and the people who make them. Look for something new, subscribe to the channels you like, and come back when they post again.\n\nThere is always something to watch on {site}.",
};

const HELP: Record<LayoutKey, string> = {
  classic:
    "Need a hand with {site}? You can change who sees your posts in Settings, and you can look for friends with the search box at the top.\n\nIf something is not working, try reloading the page.",
  photo:
    "Need a hand with {site}? You can post a picture with the plus button, and look for people from the search box.\n\nIf a picture will not load, try reloading the page.",
  "short-posts":
    "Need a hand with {site}? Press the post button to write something, press a post to reply to it, and find people from the search box.\n\nIf your feed looks out of date, try reloading the page.",
  forum:
    "Need a hand with {site}? Each community has its own rules, which you can read from its page. Vote on posts you like, and reply to start a conversation.\n\nIf something is not working, try reloading the page.",
  live: "Need a hand with {site}? Press a stream to watch it, and write in the chat box to join in. Each channel has its own chat rules.\n\nIf a stream looks stuck, try reloading the page.",
  "short-video":
    "Need a hand with {site}? Swipe or scroll to the next video, and press the heart if you liked it.\n\nIf a video will not play, try reloading the page.",
  video:
    "Need a hand with {site}? Press a video to watch it, and use the search box to look for something in particular.\n\nIf a video will not play, try reloading the page.",
};

/** The pages that read the same on every kind of site. */
const GENERIC: Record<Exclude<WrittenPageKey, "about" | "help">, Page> = {
  press: {
    title: "Press",
    text: "Writing about {site}? We are happy to answer questions.\n\nTell us what you are working on and when it is due, and we will get back to you as soon as we can.",
  },
  careers: {
    title: "Careers",
    text: "We are a small team, and we like working together.\n\nThere are no open roles on {site} right now. Check back soon.",
  },
  blog: {
    title: "Blog",
    text: "News and notes from the people who make {site}.\n\nThere is nothing new today. Come back soon.",
  },
  developers: {
    title: "Developers",
    text: "Want to build something with {site}? We are working on tools for people who make things.\n\nThey are not ready yet. Check back soon.",
  },
  accessibility: {
    title: "Accessibility",
    text: "We want {site} to work for everyone.\n\nYou can make text larger with your browser's zoom, and you can move around the site with the keyboard. If something is hard to use, please tell us.",
  },
  advertising: {
    title: "Advertising",
    text: "Want to reach people on {site}?\n\nOur advertising tools are being built. Check back soon.",
  },
  "ad-choices": {
    title: "Ad choices",
    text: "Ads on {site} are marked, so you can tell them from posts.\n\nIf you would rather not see an ad, you can hide it from its menu.",
  },
  cookies: {
    title: "Cookies",
    text: "{site} uses cookies to make the site work.\n\nYou can turn cookies off in your browser's settings. Some parts of {site} may not work without them.",
  },
  safety: {
    title: "Safety",
    text: "Everyone on {site} should feel welcome.\n\nBe kind, and report anything that does not belong. If you are worried about someone, reach out to a person you trust.",
  },
  creators: {
    title: "Creators",
    text: "People who make things are what {site} is for.\n\nWe are building programs to help you do more with what you make. Check back soon.",
  },
  terms: {
    title: "Terms",
    text: "These are the terms for using {site}.\n\nBe kind to other people. Do not post anything that is not yours to post. We may change these terms, and we will say so here when we do.",
  },
  privacy: {
    title: "Privacy",
    text: "This page is about privacy on {site}.\n\nYou can change who sees your posts in Settings. If you have a question, write to us.",
  },
};

const ABOUT_TITLE = "About {site}";
const HELP_TITLE = "Help";

/**
 * The wording a page has until a study writes its own, with `{site}` for the site's name. A kind of
 * site words About and Help its own way, and the rest read the same everywhere.
 */
export function defaultWrittenPage(layout: LayoutKey, key: WrittenPageKey): Page {
  if (key === "about") return { title: ABOUT_TITLE, text: ABOUT[layout] };
  if (key === "help") return { title: HELP_TITLE, text: HELP[layout] };
  return GENERIC[key];
}

/** Where a page's file is, in the study's folder: one for everyone, or one for a condition. */
export function sitePageFile(key: string, condition?: string): string {
  return condition ? `site-pages/${key}.${condition}.md` : `site-pages/${key}.md`;
}

/**
 * Reads a page file. Front matter is optional: a first line `---`, then `title: ...` and
 * `hide: true` lines, then `---`. Nothing else in it is read.
 */
export function readSitePageFile(file: string): SitePageFile {
  const content = file.replaceAll("\r\n", "\n");
  const lines = content.split("\n");
  if (lines[0] !== "---") return { title: null, hide: false, text: content };
  const end = lines.indexOf("---", 1);
  if (end === -1) return { title: null, hide: false, text: content };
  let title: string | null = null;
  let hide = false;
  for (const line of lines.slice(1, end)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (name === "title" && value) title = value;
    if (name === "hide") hide = value === "true";
  }
  return { title, hide, text: lines.slice(end + 1).join("\n") };
}

/** The file for a page, the reverse of `readSitePageFile`. */
export function writeSitePageFile(page: SitePageFile): string {
  const lines: string[] = [];
  if (page.title !== null) lines.push(`title: ${page.title}`);
  if (page.hide) lines.push("hide: true");
  // Text that starts like front matter needs an empty block in front, so it reads back as text.
  if (lines.length === 0 && !page.text.startsWith("---\n")) return page.text;
  return `---\n${lines.map((line) => `${line}\n`).join("")}---\n${page.text}`;
}

/** Puts the site's name where a page says `{site}`. */
export function fillSiteName(text: string, site: string): string {
  return text.replaceAll("{site}", site);
}

/**
 * The page a participant in a condition sees for a key, or null where there isn't one (the control
 * says it isn't available, or isn't drawn). `pages` holds a study's files by path.
 *
 * A study's own terms and privacy pages (`site.terms`, `site.privacy`) show whenever they exist.
 * Everything else needs `sitePages` on and the `decor` feature on, and a file: the catalog's
 * defaults are copied into a saved version as files, so nothing here reads them.
 */
export function resolveSitePage(
  settings: StudySettings,
  pages: Record<string, string>,
  conditionKey: string,
  key: string,
): { key: string; title: string; text: string } | null {
  const site = settings.site.name;
  const own =
    key === "terms" ? settings.site.terms : key === "privacy" ? settings.site.privacy : undefined;
  const ownFile = own === undefined ? undefined : pages[own];
  if (ownFile !== undefined) {
    const page = readSitePageFile(ownFile);
    const title = page.title ?? (key === "terms" ? "Terms" : "Privacy");
    return {
      key,
      title: fillSiteName(title, site),
      text: fillSiteName(page.text, site),
    };
  }

  if (!settings.sitePages) return null;
  if (!featuresFor(settings, conditionKey).decor) return null;
  if (!(WRITTEN_PAGE_KEYS as readonly string[]).includes(key)) return null;

  const file = pages[sitePageFile(key, conditionKey)] ?? pages[sitePageFile(key)];
  if (file === undefined) return null;
  const page = readSitePageFile(file);
  if (page.hide) return null;
  const title = page.title ?? defaultWrittenPage(layoutFor(settings), key as WrittenPageKey).title;
  return { key, title: fillSiteName(title, site), text: fillSiteName(page.text, site) };
}
