import { describe, expect, it } from "vitest";
import { conditionHasAds, fillAdWhy } from "./ads.ts";
import { eventPayloadSchemas } from "./events.ts";
import { FEATURES } from "./features/catalog.ts";
import { LAYOUT_KEYS } from "./features/templates.ts";
import {
  defaultSettingsPage,
  resolveSettingsPage,
  SETTINGS_LAYOUT,
  settingsPagesFor,
} from "./settings-pages.ts";
import { AD_LAYOUTS, defaultWrittenPage, resolveSitePage, writtenPagesFor } from "./site-pages.ts";
import { prerollAdSchema, studySettingsSchema } from "./study/definition.ts";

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

const withAds = (on: boolean) =>
  settings({ platform: { style: "mixed", layout: "classic", features: { ads: on, decor: true } } });
const withPreroll = settings({
  platform: {
    style: "mixed",
    template: "videoPlatform",
    features: { ads: false, decor: true },
    prerolls: {
      every: 1,
      ads: [{ id: "x", video: "x.mp4", advertiser: "Someone", conditions: ["treatment"] }],
    },
  },
});

const writtenFile = { "site-pages/ad-why.md": "---\ntitle: Why am I seeing this ad?\n---\nHi." };
describe("ads in the catalog", () => {
  it("has the pages on every kind of site but Live", () => {
    for (const layout of LAYOUT_KEYS) {
      const has = layout !== "live";
      expect(writtenPagesFor(layout).includes("ad-why"), layout).toBe(has);
      expect(settingsPagesFor(layout).includes("ad-preferences"), layout).toBe(has);
      expect(AD_LAYOUTS.includes(layout)).toBe(has);
    }
  });

  it("words the default without a claim about data", () => {
    const page = defaultWrittenPage("photo", "ad-why");
    expect(page.title).toBe("Why am I seeing this ad?");
    expect(page.text).toBe(
      "Businesses pay {site} to show ads, and that helps keep {site} free. You can choose topics you'd like to see fewer ads about in Ad preferences.",
    );
    for (const word of ["activity", "data", "information", "interests"]) {
      expect(page.text.toLowerCase()).not.toContain(word);
    }
  });

  it("has one group of eight topic switches, all on", () => {
    const page = defaultSettingsPage("video", "ad-preferences");
    expect(page.title).toBe("Ad preferences");
    expect(page.groups).toHaveLength(1);
    expect(page.groups[0]?.title).toBe("Topics");
    const list = page.groups[0]?.settings ?? [];
    expect(list).toHaveLength(8);
    expect(list.every((s) => s.kind === "switch" && s.default)).toBe(true);
    expect(new Set(list.map((s) => s.key)).size).toBe(8);
  });

  it("is the last line where each settings page lists it", () => {
    const lastOf = (layout: "classic" | "photo" | "forum" | "short-video", heading: string) =>
      SETTINGS_LAYOUT[layout].sections.find((s) => s.heading === heading)?.pages.at(-1);
    expect(lastOf("classic", "Your activity")).toBe("ad-preferences");
    expect(lastOf("photo", "How you use {site}")).toBe("ad-preferences");
    expect(lastOf("forum", "Privacy")).toBe("ad-preferences");
    expect(lastOf("short-video", "Content and display")).toBe("ad-preferences");
    for (const layout of ["short-posts", "video"] as const) {
      expect(settingsPagesFor(layout).at(-1)).toBe("ad-preferences");
    }
    expect(settingsPagesFor("live")).not.toContain("ad-preferences");
  });

  it("is a new version of the ads and decor features, and the ads one has the event", () => {
    expect(FEATURES.ads.version).toBe(2);
    expect(FEATURES.decor.version).toBe(6);
    expect(FEATURES.ads.events).toContain("ad.why_opened");
  });
});

describe("conditionHasAds", () => {
  it("is true with the ads feature, or with pre-roll ads in the condition", () => {
    expect(conditionHasAds(withAds(true), "control")).toBe(true);
    expect(conditionHasAds(withAds(false), "control")).toBe(false);
    expect(conditionHasAds(withPreroll, "treatment")).toBe(true);
    expect(conditionHasAds(withPreroll, "control")).toBe(false);
  });
});

describe("the ads gate", () => {
  it("shows ad-why and ad-preferences only where there are ads", () => {
    const prefs = {
      "site-pages/ad-preferences.yaml":
        "title: Ad preferences\ngroups:\n  - settings:\n      - key: a\n        label: A\n        switch: true\n",
    };
    expect(resolveSitePage(withAds(true), writtenFile, "control", "ad-why")).not.toBeNull();
    expect(resolveSitePage(withAds(false), writtenFile, "control", "ad-why")).toBeNull();
    expect(resolveSitePage(withPreroll, writtenFile, "treatment", "ad-why")).not.toBeNull();
    expect(resolveSitePage(withPreroll, writtenFile, "control", "ad-why")).toBeNull();
    expect(resolveSettingsPage(withAds(true), prefs, "control", "ad-preferences")).not.toBeNull();
    expect(resolveSettingsPage(withAds(false), prefs, "control", "ad-preferences")).toBeNull();
  });

  it("shows ad-preferences for a pre-roll condition on the video site", () => {
    const prefs = {
      "site-pages/ad-preferences.yaml":
        "title: Ad preferences\ngroups:\n  - settings:\n      - key: a\n        label: A\n        switch: true\n",
    };
    expect(resolveSettingsPage(withPreroll, prefs, "treatment", "ad-preferences")).not.toBeNull();
    expect(resolveSettingsPage(withPreroll, prefs, "control", "ad-preferences")).toBeNull();
  });
});

describe("fillAdWhy", () => {
  it("puts the site's name in an ad's own text", () => {
    expect(fillAdWhy("From {site}, for {site}.", "Demo")).toBe("From Demo, for Demo.");
  });
});

describe("pre-roll why", () => {
  const ad = { id: "x", video: "x.mp4", advertiser: "Someone" };
  it("is 1 to 500 characters", () => {
    expect(prerollAdSchema.safeParse({ ...ad, why: "Because." }).success).toBe(true);
    expect(prerollAdSchema.safeParse({ ...ad, why: "" }).success).toBe(false);
    expect(prerollAdSchema.safeParse({ ...ad, why: "a".repeat(501) }).success).toBe(false);
  });
});

describe("ad.why_opened", () => {
  it("takes a post or a pre-roll, and nothing else", () => {
    const schema = eventPayloadSchemas["ad.why_opened"];
    expect(schema.safeParse({ ad: "p1", kind: "post" }).success).toBe(true);
    expect(schema.safeParse({ ad: "x", kind: "preroll" }).success).toBe(true);
    expect(schema.safeParse({ ad: "p1", kind: "banner" }).success).toBe(false);
  });
});
