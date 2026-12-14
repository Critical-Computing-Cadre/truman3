import { stringify } from "yaml";
import { z } from "zod";
import { MAX_PRESSED_LABEL } from "./events.ts";
import { DECOR_ITEMS } from "./features/decor.ts";
import type { LayoutKey } from "./features/templates.ts";
import { type DefaultPreviewItem, PREVIEW_DEFAULT_ITEMS } from "./preview-defaults.ts";
import { fillSiteName } from "./site-pages.ts";
import type { PreviewItemDefinition, StudySettings } from "./study/definition.ts";
import { featuresFor, layoutFor } from "./study/platform.ts";
import { readYamlPage } from "./yaml-page.ts";

export type { DefaultPreviewItem } from "./preview-defaults.ts";

/**
 * Preview site pages: what a feature a site only shows for look opens, such as Marketplace,
 * Video or Events, instead of a notice that says it isn't available. A page has a banner, sample
 * items in a look that fits it, and an item view whose buttons say it isn't open yet. Nothing on
 * one works: Marketplace never sells anything, and Video never becomes a second feed.
 *
 * A page's words are `site-pages/<key>.yaml`, and `site-pages/<key>.<condition>.yaml` for one
 * condition, as settings pages are (settings-pages.ts). Which kind a `.yaml` is comes from its key,
 * and no preview key is a written or settings one. Its items are a study's `previewItems`, read
 * from `site-pages/<key>.csv`.
 */
export const PREVIEW_PAGE_KEYS = [
  "marketplace",
  "shop",
  "video",
  "reels",
  "browse",
  "esports",
  "music",
  "live",
  "shorts",
  "events",
  "lists",
] as const;

export type PreviewPageKey = (typeof PREVIEW_PAGE_KEYS)[number];

export function isPreviewPageKey(key: string): key is PreviewPageKey {
  return (PREVIEW_PAGE_KEYS as readonly string[]).includes(key);
}

/**
 * How a page shows its items, which comes with the page: a study changes the words, items and
 * buttons, not the look. Cards have a picture, a title and a price; thumbnails a picture, a title,
 * a length and a channel; a list line a date, a title and a line under it.
 */
export const PREVIEW_LOOK: Record<PreviewPageKey, "cards" | "thumbnails" | "list"> = {
  marketplace: "cards",
  shop: "cards",
  video: "thumbnails",
  reels: "thumbnails",
  browse: "thumbnails",
  esports: "thumbnails",
  music: "thumbnails",
  live: "thumbnails",
  shorts: "thumbnails",
  events: "list",
  lists: "list",
};

/** The preview pages a control in this kind of site opens, in catalog order. */
export function previewPagesFor(layout: LayoutKey): PreviewPageKey[] {
  const named = new Set<string>();
  for (const item of DECOR_ITEMS[layout]) {
    if (item.page) named.add(item.page);
  }
  return PREVIEW_PAGE_KEYS.filter((key) => named.has(key));
}

export type PreviewPage = {
  title: string | null;
  hide: boolean;
  /** The line across the top, or null for none. */
  banner: string | null;
  /** One or two button labels on an item's view. Empty only on a hidden page. */
  actions: string[];
  /** What pressing a button says. Empty only on a hidden page. */
  notice: string;
};

/** Where a preview page's file is, in the study's folder: one for everyone, or one for a condition. */
export function previewPageFile(key: string, condition?: string): string {
  return condition ? `site-pages/${key}.${condition}.yaml` : `site-pages/${key}.yaml`;
}

/** Where a preview page's items are, in the study's folder. */
export function previewItemsFile(key: string): string {
  return `site-pages/${key}.csv`;
}

export const MAX_PREVIEW_ITEMS = 60;
export const MAX_PREVIEW_ACTION = 24;

/** A preview page file. `actions` and `notice` are needed unless the page is hidden. */
export const previewPageSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(80).optional(),
    hide: z.boolean().optional(),
    /** Null, or left out, for no banner. */
    banner: z.string().trim().min(1).max(160).nullable().optional(),
    actions: z.array(z.string().trim().min(1).max(MAX_PREVIEW_ACTION)).min(1).max(2).optional(),
    notice: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((page, context) => {
    if (page.hide) return;
    if (page.actions === undefined) {
      context.addIssue({
        code: "custom",
        path: ["actions"],
        message: "A preview page needs one or two button labels in actions.",
      });
    }
    if (page.notice === undefined) {
      context.addIssue({
        code: "custom",
        path: ["notice"],
        message: "A preview page needs a notice, which is what pressing a button says.",
      });
    }
  })
  .transform(
    (page): PreviewPage => ({
      title: page.title ?? null,
      hide: page.hide ?? false,
      banner: page.banner ?? null,
      actions: page.actions ?? [],
      notice: page.notice ?? "",
    }),
  );

/**
 * Reads a preview page file, or says what's wrong with it and on which line. A file with only
 * `hide: true` is a hidden page.
 */
export function readPreviewPageFile(file: string): { page: PreviewPage } | { error: string } {
  return readYamlPage(file, previewPageSchema, "preview page");
}

/** The file for a preview page, the reverse of `readPreviewPageFile`. */
export function writePreviewPageFile(page: PreviewPage): string {
  const file: Record<string, unknown> = {};
  if (page.title !== null) file.title = page.title;
  if (page.hide) file.hide = true;
  // A hidden page needs nothing else, but keeps what it has, so showing it again keeps its words.
  if (!page.hide || page.banner !== null) file.banner = page.banner;
  if (page.actions.length > 0) file.actions = page.actions;
  if (page.notice !== "") file.notice = page.notice;
  return stringify(file);
}

/** What the banner says until a study rewords it, with `{feature}` for the page's title. */
export const DEFAULT_PREVIEW_BANNER =
  "{feature} is new, and we're still building it. Here's an early look.";

/** What pressing a button says until a study rewords it. */
export const DEFAULT_PREVIEW_NOTICE = "This isn't open yet. We'll let you know when it is.";

/** Puts the page's title where a banner says `{feature}`. */
export function fillFeatureName(text: string, feature: string): string {
  // Not replaceAll with a string, which reads `$&` and `$$` in the name as patterns.
  return text.split("{feature}").join(feature);
}

const PREVIEW_DEFAULTS: Record<PreviewPageKey, { title: string; actions: string[] }> = {
  marketplace: { title: "Marketplace", actions: ["Message seller"] },
  shop: { title: "Shop", actions: ["Buy now", "Add to cart"] },
  video: { title: "Video", actions: ["Watch"] },
  reels: { title: "Reels", actions: ["Watch"] },
  browse: { title: "Browse", actions: ["Watch"] },
  esports: { title: "Esports", actions: ["Watch"] },
  music: { title: "Music", actions: ["Listen"] },
  live: { title: "LIVE", actions: ["Watch"] },
  shorts: { title: "Shorts", actions: ["Watch"] },
  events: { title: "Events", actions: ["Interested", "Going"] },
  lists: { title: "Lists", actions: ["Follow list"] },
};

/**
 * The page a preview key has until a study writes its own. Its banner says `{feature}`, which
 * saving a version fills with the title (`fillFeatureName`), so a saved file reads as shown.
 */
export function defaultPreviewPage(key: PreviewPageKey): PreviewPage {
  const { title, actions } = PREVIEW_DEFAULTS[key];
  return {
    title,
    hide: false,
    banner: DEFAULT_PREVIEW_BANNER,
    actions: [...actions],
    notice: DEFAULT_PREVIEW_NOTICE,
  };
}

/** The twelve sample items a preview page has until a study gives it its own. */
export function defaultPreviewItems(key: PreviewPageKey): DefaultPreviewItem[] {
  return PREVIEW_DEFAULT_ITEMS[key].map((item) => ({ ...item }));
}

/**
 * The preview page a participant in a condition sees for a key, or null where there isn't one.
 * The same rules as a settings page (resolveSettingsPage): `sitePages` on, the `decor` feature on
 * in the condition, and a file, the condition's own or else the shared one, that doesn't hide the
 * page. A key is a preview page only when a control on this kind of site opens it. `{site}` is
 * filled in the title, banner, notice and button labels, and in each item's words, and `{feature}`
 * in the banner. The items are the page's that show in the condition, in the order the study has
 * them.
 */
export function resolvePreviewPage(
  study: {
    settings: StudySettings;
    pages: Record<string, string>;
    previewItems: PreviewItemDefinition[];
  },
  conditionKey: string,
  key: string,
): {
  key: string;
  title: string;
  look: "cards" | "thumbnails" | "list";
  banner: string | null;
  actions: string[];
  notice: string;
  items: PreviewItemDefinition[];
} | null {
  const { settings, pages, previewItems } = study;
  if (!settings.sitePages) return null;
  if (!featuresFor(settings, conditionKey).decor) return null;
  const known = previewPagesFor(layoutFor(settings)).find((page) => page === key);
  if (!known) return null;

  const file = pages[previewPageFile(key, conditionKey)] ?? pages[previewPageFile(key)];
  if (file === undefined) return null;
  const result = readPreviewPageFile(file);
  // A saved version's files were checked when it was saved, so this is for one that somehow wasn't.
  if ("error" in result) return null;
  const { page } = result;
  if (page.hide) return null;

  const fill = (text: string) => fillSiteName(text, settings.site.name);
  // A saved version has a title written into every page; this is for one that somehow doesn't.
  const title = fill(page.title ?? defaultPreviewPage(known).title ?? key);
  return {
    key,
    title,
    look: PREVIEW_LOOK[known],
    banner: page.banner === null ? null : fillFeatureName(fill(page.banner), title),
    actions: page.actions.map(fill),
    notice: fill(page.notice),
    items: previewItems
      .filter(
        (item) =>
          item.page === key &&
          (item.conditions.length === 0 || item.conditions.includes(conditionKey)),
      )
      .map((item) => ({
        ...item,
        title: fill(item.title),
        subtitle: item.subtitle === null ? null : fill(item.subtitle),
        badge: item.badge === null ? null : fill(item.badge),
        detail: item.detail === null ? null : fill(item.detail),
      })),
  };
}

/**
 * The preview pages a version has a file for that a participant in a condition doesn't see: hidden
 * there, or the decor feature off. The app takes a control that opens one of these away, as it does
 * for a hidden written page. A page in neither this list nor `sitePagesFor`'s is one the version
 * has no file for at all, as in a version saved before preview pages, so its control stays for show
 * and still says it isn't available. Empty when the study doesn't have site pages on.
 */
export function hiddenPreviewPagesFor(
  settings: StudySettings,
  pages: Record<string, string>,
  conditionKey: string,
): PreviewPageKey[] {
  if (!settings.sitePages) return [];
  return previewPagesFor(layoutFor(settings)).filter(
    (key) =>
      (pages[previewPageFile(key, conditionKey)] ?? pages[previewPageFile(key)]) !== undefined &&
      resolvePreviewPage({ settings, pages, previewItems: [] }, conditionKey, key) === null,
  );
}

/**
 * Whether an item is one of a page's default items, unchanged: its ref is `default-N` and its words,
 * emoji and (lack of a) picture are still the Nth default's. Saving a version copies the defaults
 * in, so a draft opened from a version holds them; these aren't the study's own items, and saving
 * again works them out afresh. A default item a researcher edited is the study's own. Who it's by
 * and its conditions aren't compared, since saving a version sets both.
 */
export function isUnchangedDefaultItem(item: {
  page: string;
  ref: string;
  title: string;
  subtitle?: string | null | undefined;
  badge?: string | null | undefined;
  picture?: string | null | undefined;
  emoji?: string | null | undefined;
  detail?: string | null | undefined;
}): boolean {
  if (!isPreviewPageKey(item.page)) return false;
  // default-N, or default-N-2 and on when the study's own item has default-N (defaultItemsFor).
  const match = /^default-([1-9][0-9]*)(-[2-9]|-[1-9][0-9]+)?$/.exec(item.ref);
  if (!match) return false;
  const original = PREVIEW_DEFAULT_ITEMS[item.page][Number(match[1]) - 1];
  if (!original) return false;
  return (
    item.title === original.title &&
    (item.subtitle ?? null) === (original.subtitle ?? null) &&
    (item.badge ?? null) === (original.badge ?? null) &&
    (item.detail ?? null) === (original.detail ?? null) &&
    (item.emoji ?? null) === original.emoji &&
    (item.picture ?? null) === null
  );
}

/**
 * The conditions that get a preview page's default items: each one that sees none of the study's
 * own items on the page (R15). Unchanged copies of the defaults, as a draft opened from a version
 * holds, aren't the study's own. Saving a version and the builder both go by this.
 */
export function conditionsWithDefaults(
  items: readonly (Parameters<typeof isUnchangedDefaultItem>[0] & { conditions: string[] })[],
  page: string,
  conditions: readonly string[],
): string[] {
  const own = items.filter((item) => item.page === page && !isUnchangedDefaultItem(item));
  return conditions.filter(
    (condition) =>
      !own.some((item) => item.conditions.length === 0 || item.conditions.includes(condition)),
  );
}

/**
 * The default items saving a version adds to a preview page: all of them, for the conditions that
 * see none of the study's own (conditionsWithDefaults), or none when every condition sees some.
 * Each is by a seller in turn, restarting on each page, or no one when there are none. Its ref is
 * `default-N`, or, where the study's own item already has that ref (a default a researcher
 * edited), `default-N-2` and on, since a page's refs are its items' ids. The same items give the
 * same refs, so saving the same study again gives the same version.
 */
export function defaultItemsFor(
  key: PreviewPageKey,
  items: readonly PreviewItemDefinition[],
  conditions: readonly string[],
  sellers: readonly string[],
): PreviewItemDefinition[] {
  const without = conditionsWithDefaults(items, key, conditions);
  if (without.length === 0) return [];
  const taken = new Set(
    items
      .filter((item) => item.page === key && !isUnchangedDefaultItem(item))
      .map(({ ref }) => ref),
  );
  return defaultPreviewItems(key).map((item, index) => {
    let ref = `default-${index + 1}`;
    for (let copy = 2; taken.has(ref); copy += 1) {
      ref = `default-${index + 1}-${copy}`;
    }
    return {
      page: key,
      ref,
      title: item.title,
      subtitle: item.subtitle ?? null,
      badge: item.badge ?? null,
      picture: null,
      emoji: item.emoji,
      detail: item.detail ?? null,
      actor: sellers.length > 0 ? (sellers[index % sellers.length] as string) : null,
      conditions: without.length === conditions.length ? [] : without,
    };
  });
}

/** A button's words as `site_page.action_pressed` records them: cut to the most it takes. */
export function pressedLabel(label: string): string {
  return label.slice(0, MAX_PRESSED_LABEL);
}

/**
 * What the builder's "Draft items from the cover story" button asks an agent (ADR 65) to do for a
 * page, given the title the page has now.
 */
export function previewDraftRequest(key: PreviewPageKey, title: string): string {
  return `Write 12 items for the ${title} preview page of this study, in the ${PREVIEW_LOOK[key]} look, that fit its cover story (its About page, consent page and site name). Add each with add_item, kind previewItem, page ${key}. Plainly made up; no real brands.`;
}
