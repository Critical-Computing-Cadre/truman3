import { defaultWrittenPage, writeSitePageFile } from "@truman3/core";
import { describe, expect, it } from "vitest";
import { type ListedPage, showAgain, statusOf, switchWarning } from "./site-pages-status.ts";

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
