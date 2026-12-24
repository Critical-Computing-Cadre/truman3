import {
  DEFAULT_PREVIEW_BANNER,
  defaultPreviewItems,
  defaultPreviewPage,
  defaultSettingsPage,
  defaultWrittenPage,
  writePreviewPageFile,
  writeSettingsPageFile,
  writeSitePageFile,
} from "@truman3/core";
import { describe, expect, it } from "vitest";
import {
  defaultNote,
  hiddenFile,
  type ListedPage,
  previewFallback,
  settingsToEdit,
  showAgain,
  statusOf,
  switchWarning,
} from "./site-pages-status.ts";

const fallback = writeSitePageFile({ ...defaultWrittenPage("forum", "about"), hide: false });
const about: ListedPage = { key: "about", fallback };
const conditions = ["control", "treatment"];
const pages = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([key, text]) => [key, { revision: 1, text }]));
const hidden = (file: string) => file.replace("---\n", "---\nhide: true\n");

describe("whether a page is the default, changed, or hidden", () => {
  it("is the default with no file", () => {
    expect(statusOf(about, pages({}), conditions)).toEqual({ changed: false, hidden: [] });
  });

  it("is the default when the file says what the default says", () => {
    expect(statusOf(about, pages({ "site-pages/about.md": `${fallback}\n` }), conditions)).toEqual({
      changed: false,
      hidden: [],
    });
  });

  it("is changed when the file says something else", () => {
    const files = pages({ "site-pages/about.md": "---\ntitle: About\n---\nOur story." });
    expect(statusOf(about, files, conditions).changed).toBe(true);
  });

  it("is the default when a condition's file says what the default says", () => {
    const files = pages({ "site-pages/about.control.md": fallback });
    expect(statusOf(about, files, conditions)).toEqual({ changed: false, hidden: [] });
  });

  it("is changed when a condition's file says something else", () => {
    const files = pages({ "site-pages/about.treatment.md": "Our story." });
    expect(statusOf(about, files, conditions).changed).toBe(true);
  });

  it("is hidden in a condition whose file hides it, and only there", () => {
    const files = pages({ "site-pages/about.control.md": hidden(fallback) });
    expect(statusOf(about, files, conditions)).toEqual({ changed: false, hidden: ["control"] });
  });

  it("is hidden everywhere when the file for everyone hides it, unless a condition shows it", () => {
    const files = pages({
      "site-pages/about.md": hidden(fallback),
      "site-pages/about.treatment.md": fallback,
    });
    expect(statusOf(about, files, conditions).hidden).toEqual(["control"]);
  });

  it("a page the study wrote itself, in site.terms, shows no status from site-pages files", () => {
    const own: ListedPage = { key: "terms", fallback: null, own: "pages/terms.md" };
    const files = pages({ "site-pages/terms.control.md": "---\nhide: true\n---\n" });
    expect(statusOf(own, files, conditions)).toEqual({ changed: false, hidden: [] });
  });
});

describe("whether a settings page is the default, changed, or hidden", () => {
  const defaults = defaultSettingsPage("classic", "notifications");
  const settingsFallback = writeSettingsPageFile(defaults);
  const notifications: ListedPage = {
    key: "notifications",
    kind: "settings",
    fallback: settingsFallback,
  };
  // The same page with its keys in another order, and its choices' defaults left out.
  const reordered = [
    "groups:",
    ...defaults.groups.flatMap((group) => [
      `  - settings:`,
      ...group.settings.flatMap((setting) => [
        `      - label: ${JSON.stringify(setting.label)}`,
        ...(setting.hint === null ? [] : [`        hint: ${JSON.stringify(setting.hint)}`]),
        `        ${setting.kind === "switch" ? `switch: ${setting.default}` : `choice: ${JSON.stringify(setting.options)}`}`,
        `        key: ${setting.key}`,
      ]),
      ...(group.title === null ? [] : [`    title: ${JSON.stringify(group.title)}`]),
    ]),
    `title: ${defaults.title}`,
  ].join("\n");

  it("is the default when its file says what the default says, in another order", () => {
    const files = pages({ "site-pages/notifications.yaml": reordered });
    expect(statusOf(notifications, files, conditions)).toEqual({ changed: false, hidden: [] });
  });

  it("is changed when a setting is renamed", () => {
    const files = pages({
      "site-pages/notifications.treatment.yaml": settingsFallback.replace(
        "label: Comments",
        "label: Replies to your posts",
      ),
    });
    expect(statusOf(notifications, files, conditions).changed).toBe(true);
  });

  it("is hidden in a condition whose file hides it, and shown again with nothing of its own", () => {
    const hiding = hiddenFile(notifications, settingsFallback);
    const files = pages({ "site-pages/notifications.control.yaml": hiding });
    expect(statusOf(notifications, files, conditions)).toEqual({
      changed: false,
      hidden: ["control"],
    });
    expect(showAgain(notifications, files, "control")).toBeNull();
  });

  it("gives a hide-only file the default's settings when shown again with a title of its own", () => {
    const files = pages({ "site-pages/notifications.yaml": "title: Alerts\nhide: true\n" });
    const shown = showAgain(notifications, files, null);
    expect(shown).toBe(writeSettingsPageFile({ ...defaults, title: "Alerts" }));
  });

  it("a condition editing a page hidden everywhere starts from the default's settings", () => {
    // Hidden for everyone by a file with no settings; the treatment's editor starts from these.
    const start = settingsToEdit(notifications, "hide: true\n");
    expect(start).toBe(writeSettingsPageFile({ ...defaults, hide: false }));
    // A hidden file with settings of its own starts from those, shown.
    const own = writeSettingsPageFile({ ...defaults, title: "Alerts", hide: true });
    expect(settingsToEdit(notifications, own)).toBe(
      writeSettingsPageFile({ ...defaults, title: "Alerts", hide: false }),
    );
    // One that can't be read is left as it is.
    expect(settingsToEdit(notifications, "title: [Alerts\n")).toBe("title: [Alerts\n");
  });
});

describe("whether a preview page is the default, changed, or hidden", () => {
  const marketplace: ListedPage = {
    key: "marketplace",
    kind: "preview",
    fallback: previewFallback("marketplace"),
  };
  const defaults = defaultPreviewPage("marketplace");
  const [first] = defaultPreviewItems("marketplace");
  // A default item as a version copies it, and a draft opened from that version holds it.
  const copied = {
    page: "marketplace",
    ref: "default-1",
    title: first?.title ?? "",
    subtitle: first?.subtitle ?? null,
    badge: first?.badge ?? null,
    picture: null,
    emoji: first?.emoji ?? null,
    detail: first?.detail ?? null,
  };
  const own = { ...copied, ref: "item-1", title: "Blue bike" };

  it("its default names the page in the banner, as a saved version does", () => {
    expect(marketplace.fallback).toBe(
      writePreviewPageFile({
        ...defaults,
        banner: "Marketplace is new, and we're still building it. Here's an early look.",
      }),
    );
  });

  it("is the default with no file and no items of the study's own", () => {
    expect(statusOf(marketplace, pages({}), conditions, [])).toEqual({
      changed: false,
      hidden: [],
    });
    // Unchanged copies of the default items aren't the study's own.
    expect(statusOf(marketplace, pages({}), conditions, [copied]).changed).toBe(false);
  });

  it("is the default when its file says {feature}, or the page's title, in the default banner", () => {
    const raw = writePreviewPageFile({ ...defaults, banner: DEFAULT_PREVIEW_BANNER });
    expect(
      statusOf(marketplace, pages({ "site-pages/marketplace.yaml": raw }), conditions).changed,
    ).toBe(false);
    const filled = pages({ "site-pages/marketplace.yaml": marketplace.fallback ?? "" });
    expect(statusOf(marketplace, filled, conditions).changed).toBe(false);
  });

  it("is changed when the banner is changed in a condition", () => {
    const files = pages({
      "site-pages/marketplace.treatment.yaml": writePreviewPageFile({
        ...defaults,
        banner: "Not available in your area yet",
      }),
    });
    expect(statusOf(marketplace, files, conditions).changed).toBe(true);
  });

  it("is changed when the study has an item of its own, or edited a default one", () => {
    expect(statusOf(marketplace, pages({}), conditions, [copied, own]).changed).toBe(true);
    const edited = { ...copied, title: "A better bike" };
    expect(statusOf(marketplace, pages({}), conditions, [edited]).changed).toBe(true);
    // Another page's items don't count.
    expect(statusOf(marketplace, pages({}), conditions, [{ ...own, page: "events" }]).changed).toBe(
      false,
    );
  });

  it("is hidden where its file hides it, and shown again with the words it had", () => {
    const hiding = hiddenFile(marketplace, marketplace.fallback ?? "");
    const files = pages({ "site-pages/marketplace.control.yaml": hiding });
    expect(statusOf(marketplace, files, conditions)).toEqual({
      changed: false,
      hidden: ["control"],
    });
    expect(showAgain(marketplace, files, "control")).toBeNull();
  });

  it("gives a hide-only file the default's words when shown again", () => {
    const files = pages({ "site-pages/marketplace.yaml": "title: Swap shop\nhide: true\n" });
    expect(showAgain(marketplace, files, null)).toBe(
      writePreviewPageFile({
        ...defaults,
        title: "Swap shop",
        banner: "Marketplace is new, and we're still building it. Here's an early look.",
      }),
    );
  });
});

describe("showing a hidden page again", () => {
  it("takes out a condition's file that was only there to hide it", () => {
    const files = pages({ "site-pages/about.control.md": hidden(fallback) });
    expect(showAgain(about, files, "control")).toBeNull();
  });

  it("keeps a condition's own wording", () => {
    const files = pages({ "site-pages/about.control.md": "---\nhide: true\n---\nOur story." });
    expect(showAgain(about, files, "control")).toBe("Our story.");
  });

  it("keeps a condition's file, no longer hidden, when the page is hidden for everyone", () => {
    const files = pages({
      "site-pages/about.md": hidden(fallback),
      "site-pages/about.control.md": hidden(fallback),
    });
    expect(showAgain(about, files, "control")).toBe(fallback);
  });

  it("writes a condition its own file when it only followed the hidden page for everyone", () => {
    const files = pages({ "site-pages/about.md": hidden(fallback) });
    expect(showAgain(about, files, "control")).toBe(fallback);
  });

  it("never writes a page with no text: a hide-only file for everyone goes back to the default", () => {
    const files = pages({ "site-pages/about.md": "---\nhide: true\n---\n" });
    expect(showAgain(about, files, null)).toBeNull();
  });

  it("follows All conditions again when a condition's file only hid the page", () => {
    const files = pages({
      "site-pages/about.md": "---\ntitle: About\n---\nOur story.",
      "site-pages/about.control.md": "---\nhide: true\n---\n",
    });
    expect(showAgain(about, files, "control")).toBeNull();
  });

  it("gives a hide-only condition file the default's text when every file only hides the page", () => {
    const files = pages({
      "site-pages/about.md": "---\nhide: true\n---\n",
      "site-pages/about.control.md": "---\nhide: true\n---\n",
    });
    expect(showAgain(about, files, "control")).toBe(fallback);
  });

  it("gives a hide-only condition file the hidden All conditions page's text", () => {
    const files = pages({
      "site-pages/about.md": "---\ntitle: About\nhide: true\n---\nOur story.",
      "site-pages/about.control.md": "---\nhide: true\n---\n",
    });
    expect(showAgain(about, files, "control")).toBe("---\ntitle: About\n---\nOur story.");
  });

  it("takes out the file for everyone when it only hid the default", () => {
    const files = pages({ "site-pages/about.md": hidden(fallback) });
    expect(showAgain(about, files, null)).toBeNull();
  });
});

describe("the warning when site pages are turned on or off", () => {
  it("says nothing before anyone has joined, or when nothing changed", () => {
    expect(switchWarning(false, false, true)).toBeNull();
    expect(switchWarning(true, true, true)).toBeNull();
    expect(switchWarning(true, false, false)).toBeNull();
  });

  it("says people see the pages once a version with them is saved and launched", () => {
    const warning = switchWarning(true, false, true);
    expect(warning).toContain("after a version with these pages is saved and launched");
    expect(warning).toContain("start a new study");
  });

  it("warns as well when the pages are turned off", () => {
    const warning = switchWarning(true, true, false);
    expect(warning).toContain("after a version without these pages is saved and launched");
    expect(warning).toContain("start a new study");
  });
});

describe("what a page with the default's words is called", () => {
  const shop: ListedPage = {
    key: "marketplace",
    kind: "preview",
    fallback: previewFallback("marketplace"),
  };
  const [standard] = defaultPreviewItems("marketplace");
  const item = (title: string) => ({ ...standard, page: "marketplace", title }) as never;

  it("is the default", () => {
    expect(defaultNote(about)).toMatch(/^The default\. /);
    expect(defaultNote(shop, [])).toMatch(/^The default\. /);
  });

  it("is only the default's words when the study has items of its own there", () => {
    expect(statusOf(shop, pages({}), conditions, [item("A bicycle")]).changed).toBe(true);
    expect(defaultNote(shop, [item("A bicycle")])).toBe(
      "The default words, with your study's own items below.",
    );
  });
});
