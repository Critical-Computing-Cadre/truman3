import { conditionHasAds } from "./ads.ts";
import { DECOR_ITEMS } from "./features/decor.ts";
import { LAYOUT_KEYS, type LayoutKey } from "./features/templates.ts";
import { type PreviewPageKey, previewPagesFor, resolvePreviewPage } from "./preview-pages.ts";
import { resolveSettingsPage, settingsPagesFor } from "./settings-pages.ts";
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
  "ad-why",
  "cookies",
  "safety",
  "creators",
  "terms",
  "privacy",
] as const;

export type WrittenPageKey = (typeof WRITTEN_PAGE_KEYS)[number];

/** A page a control in `DECOR_ITEMS` can open: a written page, or a preview page. */
export type SitePageKey = WrittenPageKey | PreviewPageKey;

export interface SitePageFile {
  title: string | null;
  hide: boolean;
  text: string;
}

/** The pages every kind of site has, whether or not one of its controls opens them. */
const EVERY_LAYOUT: readonly WrittenPageKey[] = ["about", "help", "terms", "privacy"];

/** The kinds of site that can show an ad: every one but Live, which has no posts and no pre-rolls. */
export const AD_LAYOUTS: readonly LayoutKey[] = LAYOUT_KEYS.filter((layout) => layout !== "live");

/** Every page a control in this kind of site opens, plus the ones every site has. */
export function writtenPagesFor(layout: LayoutKey): WrittenPageKey[] {
  const named = new Set<string>(EVERY_LAYOUT);
  if (AD_LAYOUTS.includes(layout)) named.add("ad-why");
  for (const item of DECOR_ITEMS[layout]) {
    if (item.page) named.add(item.page);
  }
  return WRITTEN_PAGE_KEYS.filter((key) => named.has(key));
}

type Page = { title: string; text: string };

/** About and Help, worded for each kind of site. They name no control a study may have turned off. */
const ABOUT: Record<LayoutKey, string> = {
  classic:
    "{site} helps people stay in touch with the people they know. See what friends and family have been up to, and keep up with what matters to you.\n\nWe are a small team, and we like hearing from you.",
  photo:
    "{site} is a place for pictures. Look at moments from other people's days, and see the world through their eyes.\n\nWe started {site} because we like looking at pictures.",
  "short-posts":
    "{site} is for short posts. Read what people are saying right now, in just a few words.\n\nWhat is happening is what {site} is about.",
  forum:
    "{site} is a set of communities. Each one is about something, from the serious to the silly, and is run by the people in it.\n\nFind a community you like and see what it is talking about.",
  live: "{site} is where people go live. Watch someone play, make, or talk in real time, along with everyone else who is watching.\n\nThe best part of {site} is the crowd.",
  "short-video":
    "{site} is for short videos. Watch a quick clip, then another one.\n\nWe are here for the funny, the clever and the odd.",
  video:
    "{site} is a place to watch videos and the people who make them. Look for something new, and come back when there is more.\n\nThere is always something to watch on {site}.",
};

const HELP: Record<LayoutKey, string> = {
  classic:
    "Need a hand with {site}? If something is not working, try reloading the page.\n\nIf that does not help, come back a little later, or write to us.",
  photo:
    "Need a hand with {site}? If a picture will not load, try reloading the page.\n\nIf that does not help, come back a little later, or write to us.",
  "short-posts":
    "Need a hand with {site}? If what you see looks out of date, try reloading the page.\n\nIf that does not help, come back a little later, or write to us.",
  forum:
    "Need a hand with {site}? Each community has its own ways of doing things, so a question about one is best asked there.\n\nIf something is not working, try reloading the page, or write to us.",
  live: "Need a hand with {site}? If a stream looks stuck, try reloading the page.\n\nIf that does not help, come back a little later, or write to us.",
  "short-video":
    "Need a hand with {site}? If a clip will not play, try reloading the page.\n\nIf that does not help, come back a little later, or write to us.",
  video:
    "Need a hand with {site}? If a video will not play, try reloading the page.\n\nIf that does not help, come back a little later, or write to us.",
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
    text: "We want {site} to work for everyone.\n\nIf something is hard to use, please tell us.",
  },
  advertising: {
    title: "Advertising",
    text: "Want to reach people on {site}?\n\nOur advertising tools are being built. Check back soon.",
  },
  "ad-choices": {
    title: "Ad choices",
    text: "Ads should always be easy to tell apart from everything else.\n\nIf you have a question about an ad, write to us.",
  },
  "ad-why": {
    title: "Why am I seeing this ad?",
    text: "Businesses pay {site} to show ads, and that helps keep {site} free. You can choose topics you'd like to see fewer ads about in Ad preferences.",
  },
  cookies: {
    title: "Cookies",
    text: "Cookies are small files that a website can ask your browser to keep.\n\nYour browser has settings for cookies, and you can change them whenever you like.",
  },
  safety: {
    title: "Safety",
    text: "Everyone on {site} should feel welcome.\n\nBe kind to one another. If you are worried about someone, reach out to a person you trust.",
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
    text: "This page is about privacy on {site}.\n\nIf you have a question, write to us.",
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
 * The page and condition a file in `site-pages/` is for, the reverse of `sitePageFile` and
 * `settingsPageFile`: the page is the name before the first dot, and the condition what's between
 * it and `.md` (a written page) or `.yaml` (a settings or preview page, told apart by the key:
 * `isSettingsPageKey`, `isPreviewPageKey`). Null for anything else, including a
 * file in a folder inside `site-pages/`, which no page can be.
 */
export function parseSitePageFile(
  file: string,
): { key: string; condition: string | null; ext: "md" | "yaml" } | null {
  if (!file.startsWith("site-pages/")) return null;
  const ext = file.endsWith(".md") ? "md" : file.endsWith(".yaml") ? "yaml" : null;
  if (ext === null) return null;
  const name = file.slice("site-pages/".length, -`.${ext}`.length);
  if (name.includes("/")) return null;
  const dot = name.indexOf(".");
  const key = dot === -1 ? name : name.slice(0, dot);
  const condition = dot === -1 ? null : name.slice(dot + 1);
  if (key === "" || condition === "") return null;
  return { key, condition, ext };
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

/**
 * Reads a study's own terms or privacy file (`site.terms`, `site.privacy`), which was written
 * before site pages had front matter: a page can start with a `---` rule and have another later.
 * So its front matter is read only when every line in it is `title: ...` or `hide: ...`, and
 * otherwise the whole file is the page's text.
 */
export function readOwnPageFile(file: string): SitePageFile {
  const content = file.replaceAll("\r\n", "\n");
  const lines = content.split("\n");
  const end = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  const frontMatter = end === -1 ? [] : lines.slice(1, end);
  if (frontMatter.every((line) => /^(title|hide):/.test(line))) {
    return readSitePageFile(content);
  }
  return { title: null, hide: false, text: content };
}

/** Puts the site's name where a page says `{site}`. */
export function fillSiteName(text: string, site: string): string {
  // Not replaceAll with a string, which reads `$&` and `$$` in the name as patterns.
  return text.split("{site}").join(site);
}

/**
 * The page a participant in a condition sees for a key, or null where there isn't one (the control
 * says it isn't available, or isn't drawn). `pages` holds a study's files by path.
 *
 * A study's own terms and privacy pages (`site.terms`, `site.privacy`) show whenever they exist.
 * Everything else needs `sitePages` on and the `decor` feature on, and a file: the catalog's
 * defaults are copied into a saved version as files, so nothing here reads them. A key is a page
 * when it's one of `WRITTEN_PAGE_KEYS`, or something the study added to the menu (`decor.add`)
 * names it.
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
    const page = readOwnPageFile(ownFile);
    const title = page.title ?? (key === "terms" ? "Terms" : "Privacy");
    return {
      key,
      title: fillSiteName(title, site),
      text: fillSiteName(page.text, site),
    };
  }

  if (!settings.sitePages) return null;
  if (!featuresFor(settings, conditionKey).decor) return null;
  const written = (WRITTEN_PAGE_KEYS as readonly string[]).includes(key);
  const added = addedPages(settings).find(({ page }) => page === key);
  if (!written && !added) return null;
  if (key === "ad-why" && !conditionHasAds(settings, conditionKey)) return null;

  const file = pages[sitePageFile(key, conditionKey)] ?? pages[sitePageFile(key)];
  if (file === undefined) return null;
  const page = readSitePageFile(file);
  if (page.hide) return null;
  // A saved version has a title written into every page; these are for one that somehow doesn't.
  const title =
    page.title ??
    (written
      ? defaultWrittenPage(layoutFor(settings), key as WrittenPageKey).title
      : (added?.label ?? key));
  return { key, title: fillSiteName(title, site), text: fillSiteName(page.text, site) };
}

/** What a study added to the menu (`decor.add`) that opens a page of its own. */
function addedPages(settings: StudySettings): { label: string; page: string }[] {
  return (settings.platform.decor?.add ?? []).flatMap(({ label, page }) =>
    page ? [{ label, page }] : [],
  );
}

/**
 * Every page a participant in a condition can open, by key, title and kind: the written pages this
 * kind of site has, those the study's own menu items open, and its own terms and privacy pages, then
 * its settings pages, then its preview pages. Null when the study doesn't have site pages on (`sitePages`), where only
 * `site.terms` and `site.privacy` show.
 */
export function sitePagesFor(
  settings: StudySettings,
  pages: Record<string, string>,
  conditionKey: string,
): { key: string; title: string; kind: "written" | "settings" | "preview" }[] | null {
  if (!settings.sitePages) return null;
  const layout = layoutFor(settings);
  const keys = new Set<string>(writtenPagesFor(layout));
  for (const { page } of addedPages(settings)) keys.add(page);
  const written = [...keys].flatMap((key) => {
    const page = resolveSitePage(settings, pages, conditionKey, key);
    return page ? [{ key: page.key, title: page.title, kind: "written" as const }] : [];
  });
  const settingsPages = settingsPagesFor(layout).flatMap((key) => {
    const page = resolveSettingsPage(settings, pages, conditionKey, key);
    return page ? [{ key: page.key, title: page.title, kind: "settings" as const }] : [];
  });
  // Items don't change a page's title, so none are needed to list it.
  const previewPages = previewPagesFor(layout).flatMap((key) => {
    const page = resolvePreviewPage({ settings, pages, previewItems: [] }, conditionKey, key);
    return page ? [{ key: page.key, title: page.title, kind: "preview" as const }] : [];
  });
  return [...written, ...settingsPages, ...previewPages];
}
