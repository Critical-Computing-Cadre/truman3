import { describe, expect, it } from "vitest";
import { FEATURES } from "./features/catalog.ts";
import { LAYOUT_KEYS } from "./features/templates.ts";
import {
  DEBRIEF_FILE,
  DEFAULT_DEBRIEF,
  debriefFor,
  debriefPlace,
  defaultSettingsPage,
  needsDebrief,
  readSettingsPageFile,
  resolveSettingsPage,
  SETTINGS_LAYOUT,
  SETTINGS_PAGE_KEYS,
  type SettingsPage,
  settingsPageFile,
  settingsPagesFor,
  settingValueValid,
  writeSettingsPageFile,
} from "./settings-pages.ts";
import { parseSitePageFile, sitePagesFor, WRITTEN_PAGE_KEYS } from "./site-pages.ts";
import { studySettingsSchema } from "./study/definition.ts";

const settings = (extra: object = {}) =>
  studySettingsSchema.parse({
    schemaVersion: 1,
    slug: "demo",
    title: "Demo",
    site: { name: "Demo" },
    length: { days: 1 },
    entry: { idParam: "PID", idLabel: "ID", source: "x" },
    conditions: {
      assignment: { method: "uniform" },
      arms: [{ key: "control" }, { key: "treatment" }],
    },
    platform: { style: "mixed", layout: "classic" },
    flow: [{ step: "feed" }],
    sitePages: true,
    ...extra,
  });

const EXAMPLE = `title: Notifications
hide: true
groups:
  - title: Push notifications
    settings:
      - key: likes
        label: Likes
        hint: When someone likes your post
        switch: true
      - key: who-can-message
        label: Who can message you
        choice: [Everyone, People you follow, No one]
        default: People you follow
`;

const EXAMPLE_PAGE: SettingsPage = {
  title: "Notifications",
  hide: true,
  groups: [
    {
      title: "Push notifications",
      settings: [
        {
          key: "likes",
          label: "Likes",
          hint: "When someone likes your post",
          kind: "switch",
          default: true,
        },
        {
          key: "who-can-message",
          label: "Who can message you",
          hint: null,
          kind: "choice",
          options: ["Everyone", "People you follow", "No one"],
          default: "People you follow",
        },
      ],
    },
  ],
};

const read = (file: string): SettingsPage => {
  const result = readSettingsPageFile(file);
  if ("error" in result) throw new Error(result.error);
  return result.page;
};

const errorOf = (file: string): string => {
  const result = readSettingsPageFile(file);
  if (!("error" in result)) throw new Error("Expected an error");
  return result.error;
};

/** A settings page file with one switch, titled as given. */
const page = (title: string) =>
  `title: ${title}\ngroups:\n  - settings:\n      - key: one\n        label: One on {site}\n        switch: true\n`;

describe("settings page files", () => {
  it("reads the example, and writes it back", () => {
    expect(read(EXAMPLE)).toEqual(EXAMPLE_PAGE);
    expect(read(writeSettingsPageFile(EXAMPLE_PAGE))).toEqual(EXAMPLE_PAGE);
  });

  it("gives a choice its first option when it has no default", () => {
    const file =
      "groups:\n  - settings:\n      - key: who\n        label: Who\n        choice: [A, B]\n";
    expect(read(file).groups[0]?.settings[0]).toEqual({
      key: "who",
      label: "Who",
      hint: null,
      kind: "choice",
      options: ["A", "B"],
      default: "A",
    });
  });

  it("reads a file with only hide: true as a hidden page", () => {
    expect(read("hide: true\n")).toEqual({ title: null, hide: true, groups: [] });
    expect(read(writeSettingsPageFile({ title: null, hide: true, groups: [] }))).toEqual({
      title: null,
      hide: true,
      groups: [],
    });
  });

  it("refuses a setting that is both a switch and a choice", () => {
    const file =
      "groups:\n  - settings:\n      - key: x\n        label: X\n        switch: true\n        choice: [A, B]\n";
    expect(errorOf(file)).toMatch(/one of switch and choice/);
  });

  it("refuses a default that isn't one of the choices", () => {
    const file =
      "groups:\n  - settings:\n      - key: x\n        label: X\n        choice: [A, B]\n        default: C\n";
    expect(errorOf(file)).toMatch(/default/);
  });

  it("refuses a key that isn't lowercase letters, numbers and dashes", () => {
    const file =
      "groups:\n  - settings:\n      - key: Likes!\n        label: X\n        switch: true\n";
    expect(errorOf(file)).toMatch(/lowercase/);
  });

  it("names the line of a YAML error", () => {
    expect(errorOf("title: A\n  groups: [\n")).toMatch(/line \d/i);
  });

  it("names the file for a page, and reads its name back", () => {
    expect(settingsPageFile("notifications")).toBe("site-pages/notifications.yaml");
    expect(settingsPageFile("notifications", "treatment")).toBe(
      "site-pages/notifications.treatment.yaml",
    );
    expect(parseSitePageFile("site-pages/notifications.treatment.yaml")).toEqual({
      key: "notifications",
      condition: "treatment",
      ext: "yaml",
    });
  });

  it("checks a value against a setting", () => {
    const [likes, who] = EXAMPLE_PAGE.groups[0]?.settings ?? [];
    if (!likes || !who) throw new Error("Expected two settings");
    expect(settingValueValid(likes, false)).toBe(true);
    expect(settingValueValid(likes, "true")).toBe(false);
    expect(settingValueValid(who, "No one")).toBe(true);
    expect(settingValueValid(who, "Nobody")).toBe(false);
    expect(settingValueValid(who, true)).toBe(false);
  });
});

describe("the settings catalog", () => {
  it("is part of the decor feature, whose version went to 4 when it gained settings pages", () => {
    // 5 since it gained preview pages (preview-pages.test.ts).
    expect(FEATURES.decor.version).toBeGreaterThanOrEqual(4);
    expect(FEATURES.decor.description).toContain("settings pages");
    expect(FEATURES.decor.events).toContain("site_page.setting_changed");
  });

  it.each(LAYOUT_KEYS)("%s: every page is in the catalog and has a default", (layout) => {
    const keys = settingsPagesFor(layout);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).toEqual(SETTINGS_LAYOUT[layout].sections.flatMap(({ pages }) => pages));
    for (const key of keys) {
      expect(SETTINGS_PAGE_KEYS).toContain(key);
      expect(WRITTEN_PAGE_KEYS as readonly string[]).not.toContain(key);
      const page = defaultSettingsPage(layout, key);
      expect(page.title?.length).toBeGreaterThan(0);
      expect(page.hide).toBe(false);
      expect(page.groups.flatMap(({ settings }) => settings).length).toBeGreaterThan(0);
      // A default is a page a study could have written.
      expect(read(writeSettingsPageFile(page))).toEqual(page);
    }
  });

  it("the settings defaults make no claims about data", () => {
    const forbidden = [
      "collect",
      "share",
      "sell",
      "retain",
      "third part",
      "track",
      "personal data",
      "personal information",
      "store",
    ];
    const names =
      /\b(facebook|instagram|twitter|x corp|tiktok|youtube|reddit|twitch|meta|google)\b/i;
    for (const layout of LAYOUT_KEYS) {
      for (const key of settingsPagesFor(layout)) {
        const page = defaultSettingsPage(layout, key);
        const words = [
          page.title ?? "",
          ...page.groups.flatMap((group) => [
            group.title ?? "",
            ...group.settings.flatMap((setting) => [
              setting.label,
              setting.hint ?? "",
              ...(setting.kind === "choice" ? setting.options : []),
            ]),
          ]),
        ].join("\n");
        for (const word of forbidden) {
          expect(words.toLowerCase(), `${layout} ${key}`).not.toContain(word);
        }
        expect(words, `${layout} ${key}`).not.toMatch(names);
      }
    }
  });
});

describe("resolveSettingsPage", () => {
  const pages = {
    "site-pages/notifications.yaml": page("Notifications"),
    "site-pages/notifications.treatment.yaml": page("Alerts"),
  };

  it("gives each condition its own version, falling back to the shared one", () => {
    const study = settings();
    expect(resolveSettingsPage(study, pages, "control", "notifications")).toEqual({
      key: "notifications",
      title: "Notifications",
      groups: [
        {
          title: null,
          settings: [
            { key: "one", label: "One on Demo", hint: null, kind: "switch", default: true },
          ],
        },
      ],
    });
    expect(resolveSettingsPage(study, pages, "treatment", "notifications")?.title).toBe("Alerts");
  });

  it("hides a page in the condition whose file says so", () => {
    const hidden = { ...pages, "site-pages/notifications.treatment.yaml": "hide: true\n" };
    expect(resolveSettingsPage(settings(), hidden, "treatment", "notifications")).toBeNull();
    expect(resolveSettingsPage(settings(), hidden, "control", "notifications")).not.toBeNull();
  });

  it("is nothing with site pages off, or decor off in the condition", () => {
    expect(
      resolveSettingsPage(settings({ sitePages: false }), pages, "control", "notifications"),
    ).toBeNull();
    const noDecor = settings({
      conditions: {
        assignment: { method: "uniform" },
        arms: [{ key: "control" }, { key: "treatment", platform: { features: { decor: false } } }],
      },
    });
    expect(resolveSettingsPage(noDecor, pages, "treatment", "notifications")).toBeNull();
    expect(resolveSettingsPage(noDecor, pages, "control", "notifications")).not.toBeNull();
  });

  it("is nothing for a key this kind of site has no settings page for", () => {
    const files = { "site-pages/playback.yaml": page("Playback") };
    expect(resolveSettingsPage(settings(), files, "control", "playback")).toBeNull();
    expect(resolveSettingsPage(settings(), {}, "control", "notifications")).toBeNull();
  });

  it("lists settings pages after written ones", () => {
    const files = {
      "site-pages/about.md": "---\ntitle: About {site}\n---\nHi",
      "site-pages/notifications.yaml": page("Notifications"),
    };
    expect(sitePagesFor(settings(), files, "control")).toEqual([
      { key: "about", title: "About Demo", kind: "written" },
      { key: "notifications", title: "Notifications", kind: "settings" },
    ]);
  });
});

describe("the debrief", () => {
  const pages = {
    "site-pages/notifications.yaml": page("Notifications"),
    "site-pages/display.yaml": page("Display"),
    [DEBRIEF_FILE]: DEFAULT_DEBRIEF,
  };

  it("names the condition's settings pages, in the layout's order", () => {
    expect(debriefFor(settings(), pages, "control")).toBe(
      "Some settings on Demo, such as Notifications and Display, were part of the study and didn't change anything on the site, for you or anyone else.",
    );
  });

  it("the debrief names only the pages this condition has", () => {
    const hidden = { ...pages, "site-pages/display.treatment.yaml": "hide: true\n" };
    expect(debriefFor(settings(), hidden, "treatment")).toBe(
      "Some settings on Demo, such as Notifications, were part of the study and didn't change anything on the site, for you or anyone else.",
    );
  });

  it("lists three or more pages with commas", () => {
    const three = { ...pages, "site-pages/language.yaml": page("Language") };
    expect(debriefFor(settings(), three, "control")).toContain(
      "such as Notifications, Display and Language,",
    );
  });

  it("is nothing for a condition with every settings page hidden, or with no settings", () => {
    const hidden = {
      ...pages,
      "site-pages/notifications.treatment.yaml": "hide: true\n",
      "site-pages/display.treatment.yaml": "hide: true\n",
    };
    expect(debriefFor(settings(), hidden, "treatment")).toBeNull();
    const empty = {
      [DEBRIEF_FILE]: DEFAULT_DEBRIEF,
      "site-pages/notifications.yaml": "title: Notifications\ngroups: []\n",
    };
    expect(debriefFor(settings(), empty, "control")).toBeNull();
  });

  it("is nothing when the survey debriefs it", () => {
    const study = settings({ debriefInSurvey: "The survey's last page" });
    expect(debriefFor(study, pages, "control")).toBeNull();
  });

  it("uses a condition's own debrief", () => {
    const own = { ...pages, "site-pages/debrief.treatment.md": "On {site}: {settings}." };
    expect(debriefFor(settings(), own, "treatment")).toBe("On Demo: Notifications and Display.");
    expect(debriefFor(settings(), own, "control")).toContain("Some settings on Demo");
  });

  it("never falls back to wording in code when the version has no debrief file", () => {
    const { [DEBRIEF_FILE]: _, ...withoutDebrief } = pages;
    expect(debriefFor(settings(), withoutDebrief, "control")).toBeNull();
    // A condition's own file is enough on its own.
    const own = { ...withoutDebrief, "site-pages/debrief.treatment.md": "On {site}." };
    expect(debriefFor(settings(), own, "treatment")).toBe("On Demo.");
    expect(debriefFor(settings(), own, "control")).toBeNull();
  });
});

describe("debriefPlace", () => {
  const redirect = { step: "exit", redirect: "https://example.org/survey" };
  const page = (name: string) => ({ step: "page", page: `pages/${name}.md` });

  it("is the last page after the feed, even with an exit message after it", () => {
    const flow = [page("intro"), { step: "feed" }, page("a"), page("b"), { step: "exit" }];
    expect(debriefPlace(settings({ flow }))).toEqual({ position: 3, where: "page" });
  });

  it("is otherwise the first exit after the feed that shows a message", () => {
    const flow = [page("intro"), { step: "feed" }, redirect, { step: "exit" }];
    expect(debriefPlace(settings({ flow }))).toEqual({ position: 3, where: "exit" });
  });

  it("is null with nothing after the feed that can show it", () => {
    expect(debriefPlace(settings({ flow: [page("intro"), { step: "feed" }, redirect] }))).toBe(
      null,
    );
  });
});

describe("needsDebrief", () => {
  const redirect = { step: "exit", redirect: "https://example.org/survey" };

  it("is true when settings can change and nothing after the feed can say so", () => {
    // No files yet: saving copies in the defaults, which have settings.
    expect(needsDebrief(settings({ flow: [{ step: "feed" }, redirect] }), {})).toBe(true);
    expect(needsDebrief(settings({ flow: [{ step: "feed" }] }), {})).toBe(true);
  });

  it("a page before the feed doesn't count as a debrief", () => {
    const flow = [{ step: "page", page: "pages/intro.md" }, { step: "feed" }, redirect];
    expect(needsDebrief(settings({ flow }), {})).toBe(true);
  });

  it("is false with a page after the feed, an exit message, or a debrief in the survey", () => {
    const after = [{ step: "feed" }, { step: "page", page: "pages/end.md" }, redirect];
    expect(needsDebrief(settings({ flow: after }), {})).toBe(false);
    expect(needsDebrief(settings({ flow: [{ step: "feed" }, { step: "exit" }] }), {})).toBe(false);
    const survey = settings({ flow: [{ step: "feed" }, redirect], debriefInSurvey: "Its end" });
    expect(needsDebrief(survey, {})).toBe(false);
  });

  it("is false when no condition has a setting to change", () => {
    const flow = [{ step: "feed" }, redirect];
    expect(needsDebrief(settings({ flow, sitePages: false }), {})).toBe(false);
    const hidden = Object.fromEntries(
      settingsPagesFor("classic").map((key) => [settingsPageFile(key), "hide: true\n"]),
    );
    expect(needsDebrief(settings({ flow }), hidden)).toBe(false);
  });
});
