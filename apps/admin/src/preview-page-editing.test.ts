import {
  DEFAULT_PREVIEW_BANNER,
  defaultPreviewPage,
  readPreviewPageFile,
  writePreviewPageFile,
} from "@truman3/core";
import { describe, expect, it } from "vitest";
import { AREA_BANNER, fromEditing, problemWith, toEditing } from "./preview-page-editing.ts";

const shop = defaultPreviewPage("shop");

describe("editing a preview page's words as a form", () => {
  it("reads the default banner, as written or with the title in it, as the default", () => {
    expect(toEditing(shop, "shop").banner).toBe("default");
    const filled = {
      ...shop,
      banner: "Shop is new, and we're still building it. Here's an early look.",
    };
    expect(toEditing(filled, "shop").banner).toBe("default");
  });

  it("reads the other banners", () => {
    expect(toEditing({ ...shop, banner: AREA_BANNER }, "shop").banner).toBe("area");
    expect(toEditing({ ...shop, banner: null }, "shop").banner).toBe("none");
    const own = toEditing({ ...shop, banner: "Coming soon to {site}" }, "shop");
    expect(own).toMatchObject({ banner: "own", ownBanner: "Coming soon to {site}" });
  });

  it("gives back the same page when nothing is changed", () => {
    expect(fromEditing(toEditing(shop, "shop"))).toEqual(shop);
    const file = writePreviewPageFile(fromEditing(toEditing(shop, "shop")));
    expect(readPreviewPageFile(file)).toEqual({ page: shop });
  });

  it("writes each banner choice, and leaves out an empty title and second button", () => {
    const editing = toEditing(shop, "shop");
    expect(fromEditing({ ...editing, banner: "area" }).banner).toBe(AREA_BANNER);
    expect(fromEditing({ ...editing, banner: "none" }).banner).toBeNull();
    expect(fromEditing({ ...editing, banner: "own", ownBanner: " Soon " }).banner).toBe("Soon");
    expect(fromEditing({ ...editing, banner: "default" }).banner).toBe(DEFAULT_PREVIEW_BANNER);
    const page = fromEditing({ ...editing, title: " ", second: " " });
    expect(page).toMatchObject({ title: null, actions: ["Buy now"] });
  });

  it("says what's missing", () => {
    const editing = toEditing(shop, "shop");
    expect(problemWith(editing)).toBeNull();
    expect(problemWith({ ...editing, first: "", second: "" })).toMatch(/button/);
    expect(problemWith({ ...editing, notice: " " })).toMatch(/notice/i);
    expect(problemWith({ ...editing, banner: "own", ownBanner: "" })).toMatch(/banner/i);
  });
});
