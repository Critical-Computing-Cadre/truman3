import { describe, expect, it } from "vitest";
import { eventPayloadSchemas } from "./events.ts";
import { DECOR_ITEMS } from "./features/decor.ts";
import { LAYOUT_KEYS } from "./features/templates.ts";
import {
  conditionsWithDefaults,
  DEFAULT_PREVIEW_BANNER,
  defaultItemsFor,
  defaultPreviewItems,
  defaultPreviewPage,
  fillFeatureName,
  hiddenPreviewPagesFor,
  isPreviewPageKey,
  isUnchangedDefaultItem,
  PREVIEW_LOOK,
  PREVIEW_PAGE_KEYS,
  type PreviewPage,
  pressedLabel,
  previewDraftRequest,
  previewItemsFile,
  previewPageFile,
  previewPagesFor,
  readPreviewPageFile,
  resolvePreviewPage,
  writePreviewPageFile,
} from "./preview-pages.ts";
import { isSettingsPageKey, SETTINGS_PAGE_KEYS } from "./settings-pages.ts";
import { sitePagesFor, WRITTEN_PAGE_KEYS } from "./site-pages.ts";
import {
  type PreviewItemDefinition,
  previewItemDefinitionSchema,
  studyDefinitionSchema,
  studySettingsSchema,
} from "./study/definition.ts";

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

const EXAMPLE = `title: Marketplace
hide: true
banner: "{feature} is new, and we're still building it. Here's an early look."
actions: [Message seller]
notice: This isn't open yet. We'll let you know when it is.
`;

describe("preview page files", () => {
  it("names a page's files", () => {
    expect(previewPageFile("marketplace")).toBe("site-pages/marketplace.yaml");
    expect(previewPageFile("marketplace", "treatment")).toBe(
      "site-pages/marketplace.treatment.yaml",
    );
    expect(previewItemsFile("marketplace")).toBe("site-pages/marketplace.csv");
  });

  it("reads the example, and writes it back the same", () => {
    const read = readPreviewPageFile(EXAMPLE);
    expect(read).toEqual({
      page: {
        title: "Marketplace",
        hide: true,
        banner: "{feature} is new, and we're still building it. Here's an early look.",
        actions: ["Message seller"],
        notice: "This isn't open yet. We'll let you know when it is.",
      },
    });
    if (!("page" in read)) throw new Error("not read");
    expect(readPreviewPageFile(writePreviewPageFile(read.page))).toEqual(read);
  });

  it("round-trips no banner, two buttons, and a page that's only hidden", () => {
    const pages: PreviewPage[] = [
      { title: null, hide: false, banner: null, actions: ["Interested", "Going"], notice: "Soon." },
      { title: "Shop", hide: false, banner: "Not here yet.", actions: ["Buy"], notice: "Soon." },
      { title: null, hide: true, banner: null, actions: [], notice: "" },
    ];
    for (const page of pages) {
      expect(readPreviewPageFile(writePreviewPageFile(page))).toEqual({ page });
    }
  });

  it("refuses three buttons, no buttons, and a label over 24 characters", () => {
    const base = "notice: Soon.\n";
    expect(readPreviewPageFile(`${base}actions: [One, Two, Three]\n`)).toHaveProperty("error");
    expect(readPreviewPageFile(`${base}actions: []\n`)).toHaveProperty("error");
    expect(readPreviewPageFile(`${base}actions: [${"x".repeat(25)}]\n`)).toHaveProperty("error");
    expect(readPreviewPageFile(`${base}actions: [${"x".repeat(24)}]\n`)).toHaveProperty("page");
  });

  it("needs buttons and a notice unless the page is hidden", () => {
    expect(readPreviewPageFile("notice: Soon.\n")).toHaveProperty("error");
    expect(readPreviewPageFile("actions: [Watch]\n")).toHaveProperty("error");
    expect(readPreviewPageFile("hide: true\n")).toEqual({
      page: { title: null, hide: true, banner: null, actions: [], notice: "" },
    });
  });

  it("says on which line something is wrong", () => {
    const result = readPreviewPageFile(`title: Shop\nactions: [Buy]\nnotice: ${"x".repeat(201)}\n`);
    expect(result).toHaveProperty("error");
    if ("error" in result) expect(result.error).toMatch(/^Line 3/);
  });
});

describe("the catalog", () => {
  it("has keys no written or settings page has", () => {
    for (const key of PREVIEW_PAGE_KEYS) {
      expect(WRITTEN_PAGE_KEYS as readonly string[]).not.toContain(key);
      expect(SETTINGS_PAGE_KEYS as readonly string[]).not.toContain(key);
      expect(isPreviewPageKey(key)).toBe(true);
      expect(isSettingsPageKey(key)).toBe(false);
    }
    expect(isSettingsPageKey("notifications")).toBe(true);
    expect(isPreviewPageKey("notifications")).toBe(false);
  });

  it("gives every page a default, a look, and twelve made-up items", () => {
    for (const key of PREVIEW_PAGE_KEYS) {
      const page = defaultPreviewPage(key);
      expect(page.title?.length, key).toBeGreaterThan(0);
      expect(page.hide).toBe(false);
      expect(page.banner).toBe(DEFAULT_PREVIEW_BANNER);
      expect(page.actions.length).toBeGreaterThanOrEqual(1);
      expect(page.actions.length).toBeLessThanOrEqual(2);
      // The default is a valid file.
      expect(readPreviewPageFile(writePreviewPageFile(page))).toEqual({ page });
      expect(["cards", "thumbnails", "list"]).toContain(PREVIEW_LOOK[key]);

      const items = defaultPreviewItems(key);
      expect(items, key).toHaveLength(12);
      for (const item of items) {
        expect(item.title.length).toBeGreaterThan(0);
        expect(item.title.length).toBeLessThanOrEqual(80);
        expect(item.emoji.length).toBeGreaterThan(0);
        expect((item.subtitle ?? "").length).toBeLessThanOrEqual(40);
        expect((item.badge ?? "").length).toBeLessThanOrEqual(40);
        expect((item.detail ?? "").length).toBeLessThanOrEqual(600);
        expect(item).not.toHaveProperty("picture");
        expect(item).not.toHaveProperty("actor");
      }
    }
  });

  it("fills the feature's name into the banner", () => {
    expect(fillFeatureName(DEFAULT_PREVIEW_BANNER, "Marketplace")).toBe(
      "Marketplace is new, and we're still building it. Here's an early look.",
    );
  });

  it("gives Marketplace and Shop cards, Events and Lists a list, the video pages thumbnails", () => {
    expect(PREVIEW_LOOK.marketplace).toBe("cards");
    expect(PREVIEW_LOOK.shop).toBe("cards");
    expect(PREVIEW_LOOK.events).toBe("list");
    expect(PREVIEW_LOOK.lists).toBe("list");
    for (const key of ["video", "reels", "browse", "esports", "music", "live", "shorts"] as const) {
      expect(PREVIEW_LOOK[key]).toBe("thumbnails");
    }
  });

  it.each(LAYOUT_KEYS)("%s: every control's preview page is offered, and opened", (layout) => {
    const offered = previewPagesFor(layout);
    const named = DECOR_ITEMS[layout].flatMap((item) =>
      item.page && isPreviewPageKey(item.page) ? [item.page] : [],
    );
    for (const key of named) expect(offered).toContain(key);
    for (const key of offered) expect(named).toContain(key);
  });

  it("opens each page from the controls the plan names", () => {
    const opener = (layout: (typeof LAYOUT_KEYS)[number], key: string) =>
      DECOR_ITEMS[layout].find((item) => item.key === key)?.page;
    expect(opener("classic", "marketplace-tab")).toBe("marketplace");
    expect(opener("classic", "marketplace")).toBe("marketplace");
    expect(opener("classic", "video")).toBe("video");
    expect(opener("classic", "events")).toBe("events");
    expect(opener("photo", "reels")).toBe("reels");
    expect(opener("short-posts", "lists")).toBe("lists");
    expect(opener("live", "browse")).toBe("browse");
    expect(opener("live", "esports")).toBe("esports");
    expect(opener("live", "music")).toBe("music");
    expect(opener("short-video", "live")).toBe("live");
    expect(opener("short-video", "shop")).toBe("shop");
    expect(opener("video", "shorts")).toBe("shorts");
    // Made-up items would claim to be the participant's own past.
    expect(opener("classic", "memories")).toBeUndefined();
    expect(opener("video", "history")).toBeUndefined();
  });

  it("the preview defaults name no real company", () => {
    const names = [
      "Facebook",
      "Instagram",
      "Twitter",
      "X Corp",
      "TikTok",
      "YouTube",
      "Reddit",
      "Twitch",
      "Meta",
      "Google",
      "Nike",
      "Apple",
      "Sony",
      "Nintendo",
      "Coca-Cola",
      "Spotify",
      "Netflix",
      "Amazon",
      "IKEA",
      "Disney",
      "Samsung",
      "Adidas",
      "Lego",
      "LEGO",
      "PlayStation",
      "Xbox",
      "eBay",
      "Etsy",
      "Craigslist",
      "Discord",
      "Snapchat",
      "Pinterest",
      "LinkedIn",
      "Threads",
      "Tumblr",
      "Kick",
    ];
    const pattern = new RegExp(`(^|[^\\w-])(${names.join("|")})(?![\\w-])`);
    for (const key of PREVIEW_PAGE_KEYS) {
      const page = defaultPreviewPage(key);
      const words = [page.title ?? "", page.banner ?? "", page.notice, ...page.actions];
      for (const item of defaultPreviewItems(key)) {
        words.push(item.title, item.subtitle ?? "", item.badge ?? "", item.detail ?? "");
      }
      for (const text of words) expect(text, key).not.toMatch(pattern);
    }
  });
});

const item = (extra: Partial<PreviewItemDefinition> & { ref: string }): PreviewItemDefinition =>
  previewItemDefinitionSchema.parse({ page: "marketplace", title: extra.ref, ...extra });

describe("previewItemDefinitionSchema", () => {
  it("fills what an item leaves out, and is on a study definition", () => {
    expect(item({ ref: "m1" })).toEqual({
      page: "marketplace",
      ref: "m1",
      title: "m1",
      subtitle: null,
      badge: null,
      picture: null,
      emoji: null,
      detail: null,
      actor: null,
      conditions: [],
    });
    const study = studyDefinitionSchema.parse({ settings: settings(), actors: [], posts: [] });
    expect(study.previewItems).toEqual([]);
  });

  it("takes an emoji as long as the builder does", () => {
    expect(() => item({ ref: "m1", emoji: "🚲".repeat(16) })).not.toThrow();
    expect(() => item({ ref: "m1", emoji: "x".repeat(33) })).toThrow();
  });
});

describe("resolvePreviewPage", () => {
  const pages = {
    "site-pages/marketplace.yaml": writePreviewPageFile({
      ...defaultPreviewPage("marketplace"),
      banner: "Welcome to {feature} on {site}.",
      actions: ["Ask {site}"],
      notice: "Not on {site} yet.",
      title: "{site} Market",
    }),
    "site-pages/marketplace.treatment.yaml": writePreviewPageFile({
      title: "Treatment market",
      hide: false,
      banner: null,
      actions: ["Buy", "Save"],
      notice: "Soon.",
    }),
  };
  const previewItems = [
    item({ ref: "m1" }),
    item({ ref: "m2", conditions: ["treatment"] }),
    item({ ref: "m3" }),
    item({ ref: "v1", page: "video" }),
  ];
  const study = (extra: object = {}) => ({ settings: settings(extra), pages, previewItems });

  it("fills in the site's name, and gives the shared file's version", () => {
    expect(resolvePreviewPage(study(), "control", "marketplace")).toEqual({
      key: "marketplace",
      title: "Demo Market",
      look: "cards",
      banner: "Welcome to Demo Market on Demo.",
      actions: ["Ask Demo"],
      notice: "Not on Demo yet.",
      items: [previewItems[0], previewItems[2]],
    });
  });

  it("fills in the site's name in an item's words", () => {
    const named = {
      ...study(),
      previewItems: [
        item({
          ref: "m1",
          title: "{site} mug",
          subtitle: "From {site}",
          badge: "{site} price",
          detail: "Says {site} on it.",
        }),
      ],
    };
    expect(resolvePreviewPage(named, "control", "marketplace")?.items[0]).toMatchObject({
      ref: "m1",
      title: "Demo mug",
      subtitle: "From Demo",
      badge: "Demo price",
      detail: "Says Demo on it.",
    });
  });

  it("gives a condition its own file, and items for it", () => {
    const page = resolvePreviewPage(study(), "treatment", "marketplace");
    expect(page?.title).toBe("Treatment market");
    expect(page?.banner).toBeNull();
    expect(page?.actions).toEqual(["Buy", "Save"]);
    expect(page?.items.map(({ ref }) => ref)).toEqual(["m1", "m2", "m3"]);
  });

  it("hides a page in the condition whose file says so", () => {
    const hidden = {
      ...study(),
      pages: { ...pages, "site-pages/marketplace.treatment.yaml": "hide: true\n" },
    };
    expect(resolvePreviewPage(hidden, "treatment", "marketplace")).toBeNull();
    expect(resolvePreviewPage(hidden, "control", "marketplace")).not.toBeNull();
  });

  it("is nothing with site pages off, or decor off in the condition", () => {
    expect(resolvePreviewPage(study({ sitePages: false }), "control", "marketplace")).toBeNull();
    const noDecor = study({
      conditions: {
        assignment: { method: "uniform" },
        arms: [{ key: "control" }, { key: "treatment", platform: { features: { decor: false } } }],
      },
    });
    expect(resolvePreviewPage(noDecor, "treatment", "marketplace")).toBeNull();
    expect(resolvePreviewPage(noDecor, "control", "marketplace")).not.toBeNull();
  });

  it("is nothing for a key this kind of site doesn't open, or without a file", () => {
    const files = {
      ...pages,
      "site-pages/shop.yaml": writePreviewPageFile(defaultPreviewPage("shop")),
    };
    expect(resolvePreviewPage({ ...study(), pages: files }, "control", "shop")).toBeNull();
    expect(resolvePreviewPage(study(), "control", "events")).toBeNull();
    expect(resolvePreviewPage(study(), "control", "notifications")).toBeNull();
  });

  it("fills the default banner with the page's title", () => {
    const files = {
      "site-pages/video.yaml": writePreviewPageFile(defaultPreviewPage("video")),
    };
    expect(resolvePreviewPage({ ...study(), pages: files }, "control", "video")?.banner).toBe(
      "Video is new, and we're still building it. Here's an early look.",
    );
  });
});

describe("sitePagesFor", () => {
  it("lists preview pages after settings pages", () => {
    const files = {
      "site-pages/about.md": "---\ntitle: About {site}\n---\nHi",
      "site-pages/marketplace.yaml": writePreviewPageFile(defaultPreviewPage("marketplace")),
    };
    expect(sitePagesFor(settings(), files, "control")).toEqual([
      { key: "about", title: "About Demo", kind: "written" },
      { key: "marketplace", title: "Marketplace", kind: "preview" },
    ]);
  });
});

describe("hiddenPreviewPagesFor", () => {
  const shown = writePreviewPageFile(defaultPreviewPage("marketplace"));

  it("names a page the version has that's hidden in the condition, apart from one it hasn't at all", () => {
    const files = {
      "site-pages/marketplace.yaml": shown,
      "site-pages/marketplace.treatment.yaml": "hide: true\n",
      // No file for events: a version saved before preview pages, whose controls stay as they were.
    };
    expect(hiddenPreviewPagesFor(settings(), files, "treatment")).toEqual(["marketplace"]);
    expect(hiddenPreviewPagesFor(settings(), files, "control")).toEqual([]);
    expect(sitePagesFor(settings(), files, "control")?.map(({ key }) => key)).toEqual([
      "marketplace",
    ]);
  });

  it("names every page the version has where the decor feature is off", () => {
    const noDecor = settings({
      conditions: {
        assignment: { method: "uniform" },
        arms: [{ key: "control" }, { key: "treatment", platform: { features: { decor: false } } }],
      },
    });
    const files = { "site-pages/marketplace.yaml": shown };
    expect(hiddenPreviewPagesFor(noDecor, files, "treatment")).toEqual(["marketplace"]);
    expect(hiddenPreviewPagesFor(noDecor, files, "control")).toEqual([]);
  });

  it("is empty without site pages", () => {
    const files = { "site-pages/marketplace.yaml": "hide: true\n" };
    expect(hiddenPreviewPagesFor(settings({ sitePages: false }), files, "control")).toEqual([]);
  });
});

describe("isUnchangedDefaultItem", () => {
  const [first] = defaultPreviewItems("marketplace");
  const item = {
    page: "marketplace",
    ref: "default-1",
    title: first?.title ?? "",
    subtitle: first?.subtitle ?? null,
    badge: first?.badge ?? null,
    picture: null,
    emoji: first?.emoji ?? null,
    detail: first?.detail ?? null,
  };

  it("is a default item whose words are still the default's", () => {
    expect(isUnchangedDefaultItem(item)).toBe(true);
    // A draft item leaves empty fields out rather than null.
    expect(isUnchangedDefaultItem({ ...item, picture: undefined })).toBe(true);
  });

  it("isn't once it's edited, or isn't a default at all", () => {
    expect(isUnchangedDefaultItem({ ...item, title: "Red bike" })).toBe(false);
    expect(isUnchangedDefaultItem({ ...item, picture: "bike.jpg" })).toBe(false);
    expect(isUnchangedDefaultItem({ ...item, ref: "default-2" })).toBe(false);
    expect(isUnchangedDefaultItem({ ...item, ref: "m1" })).toBe(false);
    expect(isUnchangedDefaultItem({ ...item, ref: "default-13" })).toBe(false);
    expect(isUnchangedDefaultItem({ ...item, page: "about" })).toBe(false);
    expect(isUnchangedDefaultItem({ ...item, ref: "default-1-x" })).toBe(false);
  });

  it("is one given another ref because the study's own item has its usual one", () => {
    expect(isUnchangedDefaultItem({ ...item, ref: "default-1-2" })).toBe(true);
    expect(isUnchangedDefaultItem({ ...item, ref: "default-1-3" })).toBe(true);
    expect(isUnchangedDefaultItem({ ...item, ref: "default-2-2" })).toBe(false);
  });
});

describe("who gets a page's default items", () => {
  const conditions = ["control", "treatment"];
  const defaults = defaultPreviewItems("marketplace");
  const copy = (index: number, extra: Partial<PreviewItemDefinition> = {}) =>
    item({
      ref: `default-${index + 1}`,
      title: defaults[index]?.title ?? "",
      subtitle: defaults[index]?.subtitle ?? null,
      badge: defaults[index]?.badge ?? null,
      emoji: defaults[index]?.emoji ?? null,
      detail: defaults[index]?.detail ?? null,
      ...extra,
    });

  it("is each condition that sees none of the study's own items on the page", () => {
    expect(conditionsWithDefaults([], "marketplace", conditions)).toEqual(conditions);
    const own = [
      item({ ref: "m1", conditions: ["treatment"] }),
      item({ ref: "v1", page: "video" }),
    ];
    expect(conditionsWithDefaults(own, "marketplace", conditions)).toEqual(["control"]);
    expect(conditionsWithDefaults([item({ ref: "m1" })], "marketplace", conditions)).toEqual([]);
    // Unchanged copies of the defaults aren't the study's own.
    expect(conditionsWithDefaults([copy(0)], "marketplace", conditions)).toEqual(conditions);
    expect(
      conditionsWithDefaults([copy(0, { title: "Edited" })], "marketplace", conditions),
    ).toEqual([]);
  });

  it("gives them all twelve, by the sellers in turn, for just those conditions", () => {
    const own = [item({ ref: "m1", conditions: ["treatment"] })];
    const added = defaultItemsFor("marketplace", own, conditions, ["ann", "bob"]);
    expect(added).toHaveLength(12);
    expect(added.map(({ ref }) => ref)).toEqual(defaults.map((_, index) => `default-${index + 1}`));
    expect(added.map(({ actor }) => actor)).toEqual(
      defaults.map((_, index) => (index % 2 === 0 ? "ann" : "bob")),
    );
    expect(added.every((each) => each.conditions.join() === "control")).toBe(true);
    expect(added.every((each) => isUnchangedDefaultItem(each))).toBe(true);
    // Every condition: no conditions listed. No one in the cast: no one.
    const everywhere = defaultItemsFor("marketplace", [], conditions, []);
    expect(everywhere.every((each) => each.conditions.length === 0 && each.actor === null)).toBe(
      true,
    );
    expect(defaultItemsFor("marketplace", [item({ ref: "m1" })], conditions, [])).toEqual([]);
  });

  it("still gives all twelve when an edited default keeps its ref, under another ref", () => {
    const edited = copy(2, { title: "A better bike", conditions: ["control"] });
    const added = defaultItemsFor("marketplace", [edited], conditions, ["ann"]);
    expect(added).toHaveLength(12);
    expect(added[2]).toMatchObject({ ref: "default-3-2", title: defaults[2]?.title });
    expect(added.every((each) => each.conditions.join() === "treatment")).toBe(true);
    expect(new Set([edited, ...added].map(({ ref }) => ref)).size).toBe(13);
    // The same items give the same refs again, so saving twice gives one version.
    expect(defaultItemsFor("marketplace", [edited, ...added], conditions, ["ann"])).toEqual(added);
  });
});

describe("pressedLabel", () => {
  it("keeps a button's words as long as an event's label can be", () => {
    expect(pressedLabel("Message seller")).toBe("Message seller");
    // A label with a long site name filled in is still a press the API records.
    const label = pressedLabel(`Ask ${"A very long site name ".repeat(10)}`);
    expect(label).toHaveLength(80);
    expect(
      eventPayloadSchemas["site_page.action_pressed"].safeParse({
        page: "marketplace",
        item: "m1",
        action: 0,
        label,
      }).success,
    ).toBe(true);
  });
});

describe("previewDraftRequest", () => {
  it("asks for items for the page, in its look", () => {
    expect(previewDraftRequest("events", "Meetups")).toBe(
      "Write 12 items for the Meetups preview page of this study, in the list look, that fit its cover story (its About page, consent page and site name). Add each with add_item, kind previewItem, page events. Plainly made up; no real brands.",
    );
  });
});
