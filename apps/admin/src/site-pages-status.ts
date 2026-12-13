import { readSitePageFile, sitePageFile, writeSitePageFile } from "@truman3/core";

/** A page in the Site pages list, as far as working out its status needs. */
export interface ListedPage {
  key: string;
  /** The file it has until a study writes its own, or null for a page only the study has. */
  fallback: string | null;
  /** A terms or privacy page the study names in `site.terms` or `site.privacy`. */
  own?: string;
}

type Pages = Record<string, { revision: number; text: string }>;

/** What a file shows, ignoring whether it's hidden, in one spelling, so two can be compared. */
export function asShown(file: string): string {
  return writeSitePageFile({ ...readSitePageFile(file), hide: false }).trim();
}

/** The file a condition reads: its own, else the one for everyone, else the fallback. */
export function fileIn(page: ListedPage, pages: Pages, condition: string | null): string | null {
  const own = condition === null ? undefined : pages[sitePageFile(page.key, condition)]?.text;
  return own ?? pages[sitePageFile(page.key)]?.text ?? page.fallback;
}

/**
 * Changed when any file of the page says something other than the default (or, for a page only
 * the study has, when it's written at all), and the conditions it's hidden in. A file that says
 * what the default says, such as a copy made by saving a version, is still the default (ruling 1).
 */
export function statusOf(
  page: ListedPage,
  pages: Pages,
  conditions: string[],
): { changed: boolean; hidden: string[] } {
  // A study's own terms or privacy page is one file, shown in every condition.
  if (page.own) return { changed: false, hidden: [] };
  const fallback = page.fallback;
  const differs = (file: string | undefined) =>
    file !== undefined && (fallback === null || asShown(file) !== asShown(fallback));
  const base = pages[sitePageFile(page.key)]?.text;
  const changed =
    differs(base) ||
    conditions.some((condition) => {
      const file = pages[sitePageFile(page.key, condition)]?.text;
      return file !== undefined && !readSitePageFile(file).hide && differs(file);
    });
  const hidden = conditions.filter((condition) => {
    const file = fileIn(page, pages, condition);
    return file !== null && readSitePageFile(file).hide;
  });
  return { changed, hidden };
}

/**
 * What "Show it again" saves for a hidden page's file: nothing (null), when the file says what it
 * would show without it, so the page follows All conditions (or the default) again; otherwise the
 * same file, no longer hidden. When what it would follow is itself hidden (the page is hidden for
 * everyone), following it would leave the page hidden, so the condition keeps a file of its own.
 * A file that only hid the page has no text, and a page can't be saved without any, so it takes
 * the text of what it would follow, or else the default's.
 */
export function showAgain(page: ListedPage, pages: Pages, condition: string | null): string | null {
  const own = pages[sitePageFile(page.key, condition ?? undefined)]?.text;
  const without = condition === null ? page.fallback : fileIn(page, pages, null);
  const read = readSitePageFile(own ?? without ?? "");
  let shown = { ...read, hide: false };
  if (shown.text.trim() === "") {
    const source = [without, page.fallback]
      .flatMap((file) => (file === null ? [] : [readSitePageFile(file)]))
      .find(({ text }) => text.trim() !== "");
    if (source) shown = { title: read.title ?? source.title, hide: false, text: source.text };
  }
  const file = writeSitePageFile(shown);
  const followable = without !== null && !readSitePageFile(without).hide;
  if (followable && asShown(file) === asShown(without)) return null;
  return file;
}

/**
 * What the builder warns when the `sitePages` switch changes on a study people have joined, or null.
 * Participants stay on the version they joined, so only people who join after a version with the
 * change is saved and launched see it.
 */
export function switchWarning(launched: boolean, savedOn: boolean, on: boolean): string | null {
  if (!launched || savedOn === on) return null;
  const change = on
    ? "People who join after a version with these pages is saved and launched will see them. People already in the study won't"
    : "People who join after a version without these pages is saved and launched will see “isn't available” notices instead. People already in the study will still see the pages";
  return `${change}, so they'd be on a different site. If that matters, start a new study instead.`;
}
