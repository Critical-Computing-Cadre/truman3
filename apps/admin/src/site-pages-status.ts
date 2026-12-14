import {
  readSettingsPageFile,
  readSitePageFile,
  type SettingsPage,
  settingsPageFile,
  sitePageFile,
  writeSettingsPageFile,
  writeSitePageFile,
} from "@truman3/core";

/** A page in the Site pages list, as far as working out its status needs. */
export interface ListedPage {
  key: string;
  /** A settings page, a YAML file of switches and choices, rather than a written one. */
  kind?: "settings";
  /** The file it has until a study writes its own, or null for a page only the study has. */
  fallback: string | null;
  /** A terms or privacy page the study names in `site.terms` or `site.privacy`. */
  own?: string;
}

type Pages = Record<string, { revision: number; text: string }>;

/** Where a page's file is: the one for everyone, or a condition's. */
export function pathOf(page: ListedPage, condition?: string | null): string {
  return page.kind === "settings"
    ? settingsPageFile(page.key, condition ?? undefined)
    : sitePageFile(page.key, condition ?? undefined);
}

/** A settings page file read, or null when it can't be. */
function readSettings(file: string): SettingsPage | null {
  const result = readSettingsPageFile(file);
  return "page" in result ? result.page : null;
}

/** Whether a page's file hides it. */
export function hides(page: ListedPage, file: string): boolean {
  return page.kind === "settings" ? readSettings(file)?.hide === true : readSitePageFile(file).hide;
}

/**
 * What a file shows, ignoring whether it's hidden, in one spelling, so two can be compared. A
 * settings page is compared as read, so the order of its keys and its formatting don't count.
 */
export function asShown(file: string, page?: ListedPage): string {
  if (page?.kind === "settings") {
    const read = readSettings(file);
    return read === null ? file.trim() : writeSettingsPageFile({ ...read, hide: false }).trim();
  }
  return writeSitePageFile({ ...readSitePageFile(file), hide: false }).trim();
}

/** The same file, hiding its page: what "Hide in this condition" saves. */
export function hiddenFile(page: ListedPage, file: string): string {
  if (page.kind === "settings") {
    const read = readSettings(file) ?? { title: null, hide: false, groups: [] };
    return writeSettingsPageFile({ ...read, hide: true });
  }
  return writeSitePageFile({ ...readSitePageFile(file), hide: true });
}

/** The file a condition reads: its own, else the one for everyone, else the fallback. */
export function fileIn(page: ListedPage, pages: Pages, condition: string | null): string | null {
  const own = condition === null ? undefined : pages[pathOf(page, condition)]?.text;
  return own ?? pages[pathOf(page)]?.text ?? page.fallback;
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
    file !== undefined && (fallback === null || asShown(file, page) !== asShown(fallback, page));
  const base = pages[pathOf(page)]?.text;
  const changed =
    differs(base) ||
    conditions.some((condition) => {
      const file = pages[pathOf(page, condition)]?.text;
      return file !== undefined && !hides(page, file) && differs(file);
    });
  const hidden = conditions.filter((condition) => {
    const file = fileIn(page, pages, condition);
    return file !== null && hides(page, file);
  });
  return { changed, hidden };
}

/**
 * What "Show it again" saves for a hidden page's file: nothing (null), when the file says what it
 * would show without it, so the page follows All conditions (or the default) again; otherwise the
 * same file, no longer hidden. When what it would follow is itself hidden (the page is hidden for
 * everyone), following it would leave the page hidden, so the condition keeps a file of its own.
 * A file that only hid the page has no text, and a page can't be saved without any, so it takes
 * the text of what it would follow, or else the default's. A settings page that only hid the page
 * takes the settings the same way.
 */
export function showAgain(page: ListedPage, pages: Pages, condition: string | null): string | null {
  const own = pages[pathOf(page, condition)]?.text;
  const without = condition === null ? page.fallback : fileIn(page, pages, null);
  const file =
    page.kind === "settings" ? shownSettings(own, without, page) : shownWritten(own, without, page);
  const followable = without !== null && !hides(page, without);
  if (followable && asShown(file, page) === asShown(without, page)) return null;
  return file;
}

function shownWritten(own: string | undefined, without: string | null, page: ListedPage): string {
  const read = readSitePageFile(own ?? without ?? "");
  let shown = { ...read, hide: false };
  if (shown.text.trim() === "") {
    const source = [without, page.fallback]
      .flatMap((file) => (file === null ? [] : [readSitePageFile(file)]))
      .find(({ text }) => text.trim() !== "");
    if (source) shown = { title: read.title ?? source.title, hide: false, text: source.text };
  }
  return writeSitePageFile(shown);
}

/**
 * What a condition's settings page editor starts from when the condition has no file of its own:
 * the file for everyone, no longer hidden. One that only hides the page, with no settings, takes
 * the default's, so "hide everywhere, show in this condition" starts from a page to change, not an
 * empty one. A file that can't be read is left as it is.
 */
export function settingsToEdit(page: ListedPage, inherited: string): string {
  return readSettings(inherited) === null ? inherited : shownSettings(undefined, inherited, page);
}

/** The same for a settings page, where a page with no settings takes the groups it would show. */
function shownSettings(own: string | undefined, without: string | null, page: ListedPage): string {
  const read = readSettings(own ?? without ?? "") ?? { title: null, hide: false, groups: [] };
  let shown = { ...read, hide: false };
  if (shown.groups.length === 0) {
    const source = [without, page.fallback]
      .flatMap((file) => {
        const read = file === null ? null : readSettings(file);
        return read === null ? [] : [read];
      })
      .find(({ groups }) => groups.length > 0);
    if (source) shown = { title: read.title ?? source.title, hide: false, groups: source.groups };
  }
  return writeSettingsPageFile(shown);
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
