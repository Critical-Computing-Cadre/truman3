import { DECOR_ITEMS, type DecorItem, type LayoutKey, SETTINGS_DECOR } from "@truman3/core";

/**
 * The things for show a study can keep or untick on this kind of site. With site pages on, the
 * settings page shows the site's settings pages in place of its lines for show, so only Help is
 * left of those; the settings pages are hidden in Site pages instead (ADR 130).
 */
export function decorToChoose(layout: LayoutKey, sitePages: boolean): DecorItem[] {
  if (!sitePages) return [...DECOR_ITEMS[layout]];
  const replaced = new Set(
    SETTINGS_DECOR.filter(({ key }) => key !== "settings-help").map(({ key }) => key),
  );
  return DECOR_ITEMS[layout].filter(({ key }) => !replaced.has(key));
}
