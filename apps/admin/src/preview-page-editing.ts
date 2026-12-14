import {
  DEFAULT_PREVIEW_BANNER,
  defaultPreviewPage,
  fillFeatureName,
  isPreviewPageKey,
  type PreviewPage,
} from "@truman3/core";

/** The banner a study can pick instead of the default, as the design names it. */
export const AREA_BANNER = "Not available in your area yet";

/** A preview page's words, as the builder's form holds them. */
export interface Editing {
  title: string;
  /** The default's banner, "Not available in your area yet", the study's own, or none. */
  banner: "default" | "area" | "own" | "none";
  /** The study's own banner, kept while another choice is picked. */
  ownBanner: string;
  /** The first button's label, and the second's, which is optional. */
  first: string;
  second: string;
  notice: string;
}

/** A page's words as the form shows them. */
export function toEditing(page: PreviewPage, key: string): Editing {
  const title = page.title ?? (isPreviewPageKey(key) ? defaultPreviewPage(key).title : key) ?? key;
  const banner = page.banner;
  const choice =
    banner === null
      ? "none"
      : banner === DEFAULT_PREVIEW_BANNER ||
          banner === fillFeatureName(DEFAULT_PREVIEW_BANNER, title)
        ? "default"
        : banner === AREA_BANNER
          ? "area"
          : "own";
  return {
    title: page.title ?? "",
    banner: choice,
    ownBanner: choice === "own" ? (banner ?? "") : "",
    first: page.actions[0] ?? "",
    second: page.actions[1] ?? "",
    notice: page.notice,
  };
}

/**
 * The page the form says. The default banner is written with `{feature}`, which the page's title
 * fills where it's shown, so renaming the page renames it in the banner too.
 */
export function fromEditing(editing: Editing): PreviewPage {
  const banner = {
    default: DEFAULT_PREVIEW_BANNER,
    area: AREA_BANNER,
    own: editing.ownBanner.trim(),
    none: null,
  }[editing.banner];
  return {
    title: editing.title.trim() || null,
    hide: false,
    banner,
    actions: [editing.first, editing.second].map((label) => label.trim()).filter(Boolean),
    notice: editing.notice.trim(),
  };
}

/** What has to change before the form can be saved, or null. */
export function problemWith(editing: Editing): string | null {
  if (editing.banner === "own" && editing.ownBanner.trim() === "") {
    return "Write your banner, or pick another.";
  }
  if (editing.first.trim() === "" && editing.second.trim() === "") {
    return "An item needs at least one button label.";
  }
  if (editing.notice.trim() === "") {
    return "Write the notice that pressing a button shows.";
  }
  return null;
}
