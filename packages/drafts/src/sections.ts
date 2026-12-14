import {
  isPreviewPageKey,
  parseSitePageFile,
  readPreviewPageFile,
  readSettingsPageFile,
  readSitePageFile,
  type StudySettings,
  studySettingsSchema,
} from "@truman3/core";
import { z } from "zod";

const { shape } = studySettingsSchema;

/**
 * Settings are saved a section at a time, as items in the draft, the same way a post is. So they get
 * the same history and undo, and two people changing different sections never collide.
 */
export const SETTINGS_SECTIONS = {
  /**
   * With whether the site's written pages show (`sitePages`), which the Site pages page turns on,
   * and where the study's survey says its settings were part of the study (`debriefInSurvey`),
   * which is set beside the debrief there.
   */
  study: z.strictObject({
    title: shape.title,
    site: shape.site,
    platform: shape.platform,
    sitePages: shape.sitePages,
    debriefInSurvey: shape.debriefInSurvey,
  }),
  /** With shared worlds, since a world's condition is part of how people are assigned. */
  conditions: z.strictObject({ conditions: shape.conditions, worlds: shape.worlds }),
  feed: z.strictObject({ feed: shape.feed, likes: shape.likes, length: shape.length }),
  flow: z.strictObject({ flow: shape.flow, entry: shape.entry }),
};

export type SectionName = keyof typeof SETTINGS_SECTIONS;

export const isSectionName = (section: string): section is SectionName =>
  Object.hasOwn(SETTINGS_SECTIONS, section);

const PAGE_PREFIX = "page:";

/** A page's text is its own section, because it's long and people work on them separately. */
export const pageSection = (key: string) => `${PAGE_PREFIX}${key}`;
export const pageKeyOf = (section: string) =>
  section.startsWith(PAGE_PREFIX) ? section.slice(PAGE_PREFIX.length) : null;

export const pageKeySchema = z.string().regex(/^[\w./-]{1,100}$/);
export const pageTextSchema = z.string().trim().min(1, "A page can't be empty.");

/** A written site page needs text after its front matter, unless it only hides the page. */
const sitePageTextSchema = pageTextSchema.refine((text) => {
  const page = readSitePageFile(text);
  return page.hide || page.text.trim() !== "";
}, "This page has no text. Write some, or hide it.");

/** The debrief can't be hidden: only `debriefInSurvey` leaves it out. */
const debriefTextSchema = sitePageTextSchema.refine(
  (text) => !readSitePageFile(text).hide,
  "The debrief can't be hidden. If the study's survey tells participants instead, say where in debriefInSurvey.",
);

/** A settings page is a YAML file, refused with what's wrong with it and on which line. */
const settingsPageTextSchema = pageTextSchema.superRefine((text, context) => {
  const result = readSettingsPageFile(text);
  if ("error" in result) {
    context.addIssue({ code: "custom", message: result.error });
  }
});

/** A preview page is a YAML file too, read with its own schema. */
const previewPageTextSchema = pageTextSchema.superRefine((text, context) => {
  const result = readPreviewPageFile(text);
  if ("error" in result) {
    context.addIssue({ code: "custom", message: result.error });
  }
});

/**
 * A site page can also be saved as null, which takes it out of the draft, so the catalog's
 * default is copied in again at the next save. Other pages can't: a flow step may need one.
 */
export const pageValueSchema = (key: string) => {
  if (!key.startsWith("site-pages/")) return pageTextSchema;
  const parsed = parseSitePageFile(key);
  // Which kind a `.yaml` is comes from its key.
  if (parsed?.ext === "yaml" && isPreviewPageKey(parsed.key)) {
    return previewPageTextSchema.nullable();
  }
  if (parsed?.ext === "yaml") return settingsPageTextSchema.nullable();
  if (parsed?.key === "debrief") return debriefTextSchema.nullable();
  return sitePageTextSchema.nullable();
};

export interface SectionItem {
  section: string;
  /** Null for a page that didn't exist before this change, so undoing it removes the page again. */
  value: unknown;
}

export interface SectionState {
  revision: number;
  value: unknown;
}

/** The part of the settings a section covers. */
export function sectionValue(settings: StudySettings, section: SectionName): unknown {
  const keys = Object.keys(SETTINGS_SECTIONS[section].shape) as (keyof StudySettings)[];
  return Object.fromEntries(keys.map((key) => [key, settings[key]]));
}

/** A draft's settings and pages: what it started with, plus each section that's been saved since. */
export function applySections(
  baseSettings: unknown,
  basePages: Record<string, string>,
  rows: readonly { data: unknown; revision: number }[],
) {
  const raw = { ...(baseSettings as object) };
  const pages = { ...basePages };
  const sections = new Map<string, SectionState>();

  for (const { data, revision } of rows) {
    const { section, value } = data as SectionItem;
    sections.set(section, { revision, value });
    const pageKey = pageKeyOf(section);
    if (pageKey === null) {
      // What a section leaves out, like shared worlds turned off, is gone, not kept from before.
      if (isSectionName(section)) {
        for (const key of Object.keys(SETTINGS_SECTIONS[section].shape)) {
          delete (raw as Record<string, unknown>)[key];
        }
      }
      Object.assign(raw, value);
    } else if (value === null) {
      delete pages[pageKey];
    } else {
      pages[pageKey] = value as string;
    }
  }

  return { settings: studySettingsSchema.parse(raw), pages, sections };
}
