import { DECOR_ITEMS, LAYOUT_KEYS } from "@truman3/core";
import { describe, expect, it } from "vitest";
import { decorToChoose } from "./for-show.ts";

describe("the things for show a study can untick", () => {
  it.each(LAYOUT_KEYS)("%s: without site pages, every one", (layout) => {
    expect(decorToChoose(layout, false)).toEqual(DECOR_ITEMS[layout]);
  });

  it.each(LAYOUT_KEYS)(
    "%s: with site pages, only Help of the settings page's, which settings pages replace",
    (layout) => {
      const choices = decorToChoose(layout, true);
      const onSettings = choices.filter(({ where }) => where === "Settings page");
      expect(onSettings.map(({ key }) => key)).toEqual(
        DECOR_ITEMS[layout].some(({ key }) => key === "settings-help") ? ["settings-help"] : [],
      );
      // Everything else is still there.
      expect(choices.filter(({ where }) => where !== "Settings page")).toEqual(
        DECOR_ITEMS[layout].filter(({ where }) => where !== "Settings page"),
      );
    },
  );
});
