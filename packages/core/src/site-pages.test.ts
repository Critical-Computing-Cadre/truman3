import { describe, expect, it } from "vitest";
import { DECOR_ITEMS } from "./features/decor.ts";
import { LAYOUT_KEYS } from "./features/templates.ts";
import { isPreviewPageKey } from "./preview-pages.ts";
import {
  defaultWrittenPage,
  fillSiteName,
  parseSitePageFile,
  readSitePageFile,
  resolveSitePage,
  sitePageFile,
  sitePagesFor,
  WRITTEN_PAGE_KEYS,
  writeSitePageFile,
  writtenPagesFor,
} from "./site-pages.ts";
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
    flow: [{ step: "feed" }],
    ...extra,
  });

describe("site page files", () => {
  it("names the file for a page, and for a condition's own version", () => {
    expect(sitePageFile("about")).toBe("site-pages/about.md");
    expect(sitePageFile("about", "treatment")).toBe("site-pages/about.treatment.md");
  });

  it("reads which page and condition a file is for", () => {
    expect(parseSitePageFile("site-pages/about.md")).toEqual({
      key: "about",
      condition: null,
      ext: "md",
    });
    expect(parseSitePageFile("site-pages/about.treatment.md")).toEqual({
      key: "about",
      condition: "treatment",
      ext: "md",
    });
    expect(parseSitePageFile("site-pages/sub/about.md")).toBeNull();
    expect(parseSitePageFile("site-pages/marketplace.csv")).toBeNull();
    expect(parseSitePageFile("pages/about.md")).toBeNull();
    expect(parseSitePageFile("site-pages/.md")).toBeNull();
    expect(parseSitePageFile("site-pages/about..md")).toBeNull();
  });

  it("reads optional front matter", () => {
    expect(readSitePageFile("---\ntitle: About us\n---\n# Hi")).toEqual({
      title: "About us",
      hide: false,
      text: "# Hi",
    });
    expect(readSitePageFile("---\nhide: true\n---\n")).toEqual({
      title: null,
      hide: true,
      text: "",
    });
    expect(readSitePageFile("# Hi\n\nThere")).toEqual({
      title: null,
      hide: false,
      text: "# Hi\n\nThere",
    });
  });

  it("reads front matter in a file with Windows line endings", () => {
    expect(
      readSitePageFile("---\r\ntitle: About us\r\nhide: true\r\n---\r\n# Hi\r\nThere"),
    ).toEqual({
      title: "About us",
      hide: true,
      text: "# Hi\nThere",
    });
  });

  it("a page with nothing after its front matter is empty", () => {
    expect(readSitePageFile("---\ntitle: X\n---\n").text).toBe("");
  });

  it("round-trips with and without front matter", () => {
    for (const page of [
      { title: "About us", hide: false, text: "# Hi\n\nThere" },
      { title: null, hide: false, text: "# Hi" },
      { title: "Gone", hide: true, text: "" },
      { title: null, hide: true, text: "Text" },
      { title: null, hide: false, text: "---\nnot front matter\n---\nbody" },
    ]) {
      expect(readSitePageFile(writeSitePageFile(page))).toEqual(page);
    }
  });
});

describe("the catalog", () => {
  it.each(LAYOUT_KEYS)(
    "%s: every control's page is offered, and every page has a default",
    (layout) => {
      const offered = writtenPagesFor(layout);
      for (const item of DECOR_ITEMS[layout]) {
        if (item.page && !isPreviewPageKey(item.page)) expect(offered).toContain(item.page);
      }
      for (const key of ["about", "help", "terms", "privacy"] as const) {
        expect(offered).toContain(key);
      }
      for (const key of offered) {
        const page = defaultWrittenPage(layout, key);
        expect(page.title.length).toBeGreaterThan(0);
        expect(page.text.length).toBeGreaterThan(0);
      }
    },
  );

  it("the defaults make no claims about data", () => {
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
    for (const layout of LAYOUT_KEYS) {
      for (const key of ["terms", "privacy", "cookies", "ad-choices", "advertising"] as const) {
        const page = defaultWrittenPage(layout, key);
        const text = `${page.title}\n${page.text}`.toLowerCase();
        for (const word of forbidden) expect(text, `${layout} ${key}`).not.toContain(word);
      }
    }
  });

  it("no default names a real platform", () => {
    const names =
      /\b(facebook|instagram|twitter|x corp|tiktok|youtube|reddit|twitch|meta|google)\b/i;
    for (const layout of LAYOUT_KEYS) {
      for (const key of WRITTEN_PAGE_KEYS) {
        const page = defaultWrittenPage(layout, key);
        expect(`${page.title}\n${page.text}`).not.toMatch(names);
      }
    }
  });

  it("about and help read differently on different kinds of site", () => {
    for (const key of ["about", "help"] as const) {
      const texts = LAYOUT_KEYS.map((layout) => defaultWrittenPage(layout, key).text);
      expect(new Set(texts).size).toBe(LAYOUT_KEYS.length);
    }
  });
});

describe("resolveSitePage", () => {
  const pages = {
    "site-pages/about.md": "---\ntitle: About {site}\n---\nFor everyone.",
    "site-pages/about.treatment.md": "For the treatment.",
  };

  it("gives each condition its own version, falling back to the shared one", () => {
    const study = settings({ sitePages: true });
    expect(resolveSitePage(study, pages, "control", "about")).toEqual({
      key: "about",
      title: "About Demo",
      text: "For everyone.",
    });
    expect(resolveSitePage(study, pages, "treatment", "about")?.text).toBe("For the treatment.");
  });

  it("hides a page in the condition whose file says so", () => {
    const study = settings({ sitePages: true });
    const hidden = { ...pages, "site-pages/about.treatment.md": "---\nhide: true\n---\n" };
    expect(resolveSitePage(study, hidden, "treatment", "about")).toBeNull();
    expect(resolveSitePage(study, hidden, "control", "about")).not.toBeNull();
  });

  it("is nothing for a key that is not a page", () => {
    const study = settings({ sitePages: true });
    expect(resolveSitePage(study, { "site-pages/nope.md": "Hi" }, "control", "nope")).toBeNull();
  });

  it("serves a page that something the study added names, under the same rules", () => {
    const added = (extra: object = {}) =>
      settings({
        sitePages: true,
        platform: {
          style: "mixed",
          decor: { add: [{ label: "Our story", page: "our-story" }, { label: "Shop" }] },
          ...extra,
        },
      });
    const story = { "site-pages/our-story.md": "How {site} began." };
    expect(resolveSitePage(added(), story, "control", "our-story")).toEqual({
      key: "our-story",
      title: "Our story",
      text: "How Demo began.",
    });
    const titled = { "site-pages/our-story.md": "---\ntitle: Where {site} began\n---\nHi" };
    expect(resolveSitePage(added(), titled, "control", "our-story")?.title).toBe(
      "Where Demo began",
    );
    const hidden = { ...story, "site-pages/our-story.treatment.md": "---\nhide: true\n---\n" };
    expect(resolveSitePage(added(), hidden, "treatment", "our-story")).toBeNull();
    expect(resolveSitePage(added(), hidden, "control", "our-story")).not.toBeNull();
    expect(
      resolveSitePage(added({ features: { decor: false } }), story, "control", "our-story"),
    ).toBeNull();
    // A file nothing added names is still not a page.
    expect(resolveSitePage(added(), { "site-pages/shop.md": "Hi" }, "control", "shop")).toBeNull();
  });

  it("lists every page a condition can open, or null with site pages off", () => {
    const study = settings({
      sitePages: true,
      site: { name: "Demo", terms: "pages/terms.md" },
      platform: { style: "mixed", decor: { add: [{ label: "Our story", page: "our-story" }] } },
    });
    const files = {
      "pages/terms.md": "Be kind.",
      "site-pages/about.md": "---\ntitle: About {site}\n---\nHi",
      "site-pages/about.treatment.md": "---\nhide: true\n---\n",
      "site-pages/help.md": "---\ntitle: Help\n---\nHi",
      "site-pages/our-story.md": "---\ntitle: Our story\n---\nHi",
      "site-pages/stray.md": "Nothing opens this.",
    };
    expect(sitePagesFor(study, files, "control")).toEqual([
      { key: "about", title: "About Demo", kind: "written" },
      { key: "help", title: "Help", kind: "written" },
      { key: "terms", title: "Terms", kind: "written" },
      { key: "our-story", title: "Our story", kind: "written" },
    ]);
    expect(sitePagesFor(study, files, "treatment")?.map(({ key }) => key)).toEqual([
      "help",
      "terms",
      "our-story",
    ]);
    const off = settings({ site: { name: "Demo", terms: "pages/terms.md" } });
    expect(sitePagesFor(off, files, "control")).toBeNull();
  });

  it("is nothing for a key with no file", () => {
    expect(resolveSitePage(settings({ sitePages: true }), pages, "control", "help")).toBeNull();
  });

  it("is nothing when site pages are off, or the decor feature is", () => {
    expect(resolveSitePage(settings(), pages, "control", "about")).toBeNull();
    expect(resolveSitePage(settings({ sitePages: false }), pages, "control", "about")).toBeNull();
    const noDecor = settings({
      sitePages: true,
      platform: { style: "mixed", features: { decor: false } },
    });
    expect(resolveSitePage(noDecor, pages, "control", "about")).toBeNull();
  });

  it("a study's own terms page shows with site pages on or off", () => {
    const own = { "pages/terms.md": "Be kind to {site}." };
    for (const sitePages of [true, false]) {
      const study = settings({ sitePages, site: { name: "Demo", terms: "pages/terms.md" } });
      expect(resolveSitePage(study, own, "control", "terms")).toEqual({
        key: "terms",
        title: "Terms",
        text: "Be kind to Demo.",
      });
    }
    const noDecor = settings({
      site: { name: "Demo", privacy: "pages/privacy.md" },
      platform: { style: "mixed", features: { decor: false } },
    });
    expect(
      resolveSitePage(noDecor, { "pages/privacy.md": "Hello" }, "control", "privacy")?.title,
    ).toBe("Privacy");
  });

  it("reads a study's own terms file as text unless its front matter is only a title or hide", () => {
    const study = settings({ site: { name: "Demo", terms: "pages/terms.md" } });
    const ruled = "---\nSection one\n\n---\nSection two";
    expect(resolveSitePage(study, { "pages/terms.md": ruled }, "control", "terms")).toEqual({
      key: "terms",
      title: "Terms",
      text: ruled,
    });
    const titled = "---\ntitle: House rules\n---\nBe kind.";
    expect(resolveSitePage(study, { "pages/terms.md": titled }, "control", "terms")).toEqual({
      key: "terms",
      title: "House rules",
      text: "Be kind.",
    });
  });

  it("fills in the site's name", () => {
    expect(fillSiteName("{site} and {site}", "Demo")).toBe("Demo and Demo");
    // A name with dollar signs goes in as written, not as a replacement pattern.
    expect(fillSiteName("Welcome to {site}.", "Buy$$ & $&")).toBe("Welcome to Buy$$ & $&.");
  });
});
