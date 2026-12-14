import {
  hasErrors,
  PREVIEW_PAGE_KEYS,
  previewItemsFile,
  previewPagesFor,
  studyDefinitionSchema,
  studySettingsSchema,
  TEMPLATES,
  type TemplateKey,
  validateStudy,
} from "@truman3/core";
import { describe, expect, it } from "vitest";
import type { CsvSpec } from "./csv.ts";
import {
  ACTORS,
  APPEAL_ANSWERS,
  AUTO_RULES,
  BANS,
  CHAT,
  COMMENTS,
  CONTEXT_NOTES,
  FLAG_ANSWERS,
  LABELS,
  POSTS,
  PREVIEW_ITEMS,
  REACTIONS,
  REMOVALS,
  REPORT_ANSWERS,
  readStudyTables,
  SPACES,
  STORIES,
  type StudyFiles,
  WATCHED,
} from "./load.ts";
import {
  blankSheets,
  sheetColumns,
  sheetPlatform,
  sheetsFor,
  UPLOAD_SHEETS,
  type UploadSheet,
} from "./sheets.ts";

const settingsFor = (template: TemplateKey, features: Record<string, boolean> = {}) =>
  studySettingsSchema.parse({
    schemaVersion: 1,
    slug: "s",
    title: "S",
    site: { name: "S" },
    length: { days: 1 },
    entry: { idParam: "PID", idLabel: "ID", source: "test" },
    conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }, { key: "b" }] },
    platform: { style: "mixed", template, features },
    flow: [{ step: "feed" }],
  });

const filesOf = (files: Record<string, string>): StudyFiles => ({
  read: (file) => files[file] ?? null,
  has: (file) => file in files,
  list: (prefix) =>
    Object.keys(files)
      .filter((file) => file.startsWith(prefix))
      .sort(),
});

describe("sheets to fill in", () => {
  it("offers watched.csv only to a study with the scheduled door", () => {
    const every = Object.fromEntries(Object.keys(TEMPLATES.classic.features).map((k) => [k, true]));
    const platform = { features: every as never, layout: "photo" as const };
    expect(sheetsFor(platform)).not.toContain("watched.csv");
    expect(sheetsFor({ ...platform, scheduled: true })).toContain("watched.csv");
  });

  it("only has columns a study folder can have", () => {
    const every = Object.fromEntries(Object.keys(TEMPLATES.classic.features).map((k) => [k, true]));
    const platform = { features: every as never, layout: "photo" as const };
    const specs = {
      ...(Object.fromEntries(
        PREVIEW_PAGE_KEYS.map((key) => [previewItemsFile(key), PREVIEW_ITEMS]),
      ) as Record<`site-pages/${string}.csv`, CsvSpec>),
      "actors.csv": ACTORS,
      "spaces.csv": SPACES,
      "posts.csv": POSTS,
      "comments.csv": COMMENTS,
      "chat.csv": CHAT,
      "reactions.csv": REACTIONS,
      "stories.csv": STORIES,
      "context-notes.csv": CONTEXT_NOTES,
      "removals.csv": REMOVALS,
      "watched.csv": WATCHED,
      "labels.csv": LABELS,
      "flag-answers.csv": FLAG_ANSWERS,
      "report-answers.csv": REPORT_ANSWERS,
      "bans.csv": BANS,
      "auto-rules.csv": AUTO_RULES,
      "appeal-answers.csv": APPEAL_ANSWERS,
    } as Record<UploadSheet, CsvSpec>;
    for (const sheet of UPLOAD_SHEETS) {
      const allowed = [...specs[sheet].required, ...specs[sheet].optional];
      expect(sheetColumns(sheet, platform).filter((column) => !allowed.includes(column))).toEqual(
        [],
      );
      expect(sheetColumns(sheet, platform)).toEqual(
        expect.arrayContaining([...specs[sheet].required]),
      );
    }
  });

  it("asks about what each kind of platform shows, and not what it doesn't", () => {
    const columns = (template: TemplateKey) =>
      sheetColumns("posts.csv", sheetPlatform(settingsFor(template)));
    expect(columns("forum")).toEqual(expect.arrayContaining(["title", "space", "ups", "downs"]));
    expect(columns("forum")).not.toContain("reposts");
    expect(columns("photo")).toEqual(expect.arrayContaining(["place", "tagged", "likedBy"]));
    expect(columns("photo")).not.toContain("title");
    expect(columns("shortPosts")).toEqual(expect.arrayContaining(["reposts", "quotes", "views"]));
    expect(columns("classic")).not.toContain("place");
    expect(sheetColumns("actors.csv", sheetPlatform(settingsFor("shortPosts")))).toContain(
      "banner",
    );
    expect(sheetColumns("actors.csv", sheetPlatform(settingsFor("classic")))).not.toContain(
      "banner",
    );
  });

  it("counts what a study turns on, in any condition", () => {
    const settings = settingsFor("classic");
    const withPlaces = {
      ...settings,
      conditions: {
        ...settings.conditions,
        arms: settings.conditions.arms.map((arm) =>
          arm.key === "b" ? { ...arm, platform: { features: { places: true } } } : arm,
        ),
      },
    };
    expect(sheetColumns("posts.csv", sheetPlatform(withPlaces))).toContain("place");
  });

  it("has a sheet for each thing the study has on, and none for what's off", () => {
    expect(sheetsFor(sheetPlatform(settingsFor("classic")))).toEqual([
      "actors.csv",
      "posts.csv",
      "comments.csv",
      "reactions.csv",
    ]);
    expect(sheetsFor(sheetPlatform(settingsFor("forum")))).toEqual(
      expect.arrayContaining(["spaces.csv", "removals.csv", "bans.csv", "auto-rules.csv"]),
    );
    expect(sheetsFor(sheetPlatform(settingsFor("photo")))).toContain("stories.csv");
    expect(sheetsFor(sheetPlatform(settingsFor("shortPosts")))).toEqual(
      expect.arrayContaining(["labels.csv", "context-notes.csv"]),
    );
    const noComments = blankSheets(sheetPlatform(settingsFor("classic", { comments: false })));
    expect([...noComments.keys()]).not.toContain("comments.csv");
  });

  it("has example rows that make a small study with nothing to fix, for every kind", () => {
    for (const template of Object.keys(TEMPLATES) as TemplateKey[]) {
      // Everything on, so every sheet and every example is checked.
      const every = Object.fromEntries(
        Object.keys(TEMPLATES.classic.features).map((key) => [key, true]),
      );
      const settings = settingsFor(template, every);
      const files = Object.fromEntries(blankSheets(sheetPlatform(settings)));
      // A stream's chat is only for the kind of site that has streams, and watched items only for
      // a study with the scheduled door, which these don't have.
      // Preview pages' items are only for a study with site pages on, which these don't have.
      expect(Object.keys(files)).toEqual(
        UPLOAD_SHEETS.filter(
          (sheet) =>
            (sheet !== "chat.csv" || template === "liveStream") &&
            sheet !== "watched.csv" &&
            !sheet.startsWith("site-pages/"),
        ),
      );
      const pictures = ["media/actors/ann.jpg", "media/posts/lake.jpg", "media/posts/sunrise.jpg"];
      const { tables, issues } = readStudyTables(
        filesOf({ ...files, ...Object.fromEntries(pictures.map((name) => [name, ""])) }),
        settings,
        UPLOAD_SHEETS,
      );
      expect(issues, template).toEqual([]);
      const study = studyDefinitionSchema.parse({ settings, ...tables });
      const problems = validateStudy(study).filter(({ severity }) => severity === "error");
      expect(problems, template).toEqual([]);
      expect(hasErrors(problems)).toBe(false);
    }
  });
});

describe("preview pages' item sheets", () => {
  it("has one for each preview page of this kind of site, with site pages on", () => {
    const off = sheetPlatform(settingsFor("classic"));
    expect(sheetsFor(off).filter((sheet) => sheet.startsWith("site-pages/"))).toEqual([]);
    const on = sheetPlatform({ ...settingsFor("classic"), sitePages: true });
    expect(sheetsFor(on).filter((sheet) => sheet.startsWith("site-pages/"))).toEqual(
      previewPagesFor("classic").map(previewItemsFile),
    );
  });

  it("are only a header, so uploading them untouched keeps the default items", () => {
    // The debrief is said in the survey, so the study checks out without a page after the feed.
    const settings = { ...settingsFor("classic"), sitePages: true, debriefInSurvey: "Survey" };
    const files = Object.fromEntries(blankSheets(sheetPlatform(settings)));
    expect(files).toHaveProperty(["site-pages/marketplace.csv"]);
    const { tables, issues } = readStudyTables(
      filesOf({ ...files, "media/actors/ann.jpg": "", "media/posts/lake.jpg": "" }),
      settings,
      UPLOAD_SHEETS,
    );
    expect(issues).toEqual([]);
    expect(files["site-pages/marketplace.csv"]).toBe(
      "id,title,subtitle,badge,picture,emoji,detail,actor,condition\n",
    );
    expect(tables.previewItems).toEqual([]);
    const study = studyDefinitionSchema.parse({ settings, ...tables });
    expect(validateStudy(study).filter(({ severity }) => severity === "error")).toEqual([]);
  });
});

describe("reading only some sheets", () => {
  const settings = settingsFor("classic");

  it("needs none of them, and still reports a broken one", () => {
    const { tables, issues } = readStudyTables(
      filesOf({
        "posts.csv": "id,actor,time,body\np1,ann,-1:00,Hello\n",
        "reactions.csv": "not,a,real,sheet\n",
      }),
      settings,
      UPLOAD_SHEETS,
    );
    expect(tables.actors).toEqual([]);
    expect(tables.posts).toHaveLength(1);
    expect(tables.reactions).toEqual([]);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every(({ file }) => file === "reactions.csv")).toBe(true);
  });

  it("still says which row has a problem, and which picture is missing", () => {
    const { issues } = readStudyTables(
      filesOf({ "posts.csv": "id,actor,time,picture\np1,ann,soon,lake.jpg\n" }),
      settings,
      UPLOAD_SHEETS,
    );
    expect(issues).toEqual([
      expect.objectContaining({
        file: "posts.csv",
        row: 2,
        message: expect.stringContaining("soon"),
      }),
      expect.objectContaining({ message: 'The image "lake.jpg" isn\'t in media/posts.' }),
    ]);
  });
});
