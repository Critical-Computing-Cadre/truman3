import { describe, expect, it } from "vitest";
import { applySections, pageValueSchema } from "./sections.ts";

const base = {
  schemaVersion: 1,
  slug: "s",
  title: "S",
  site: { name: "S" },
  length: { days: 1 },
  entry: { idParam: "PID", idLabel: "ID", source: "test" },
  conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }] },
  flow: [{ step: "feed" }],
};
const conditions = base.conditions;

describe("applySections", () => {
  it("takes a section's settings from its latest save, including what it leaves out", () => {
    const shared = applySections(base, {}, [
      {
        revision: 1,
        data: { section: "conditions", value: { conditions, worlds: { size: 4, waitMinutes: 5 } } },
      },
    ]);
    expect(shared.settings.worlds).toEqual({ size: 4, waitMinutes: 5 });

    // Turning shared worlds off leaves the key out, and that removes it.
    const solo = applySections({ ...base, worlds: { size: 4, waitMinutes: 5 } }, {}, [
      { revision: 2, data: { section: "conditions", value: { conditions } } },
    ]);
    expect(solo.settings.worlds).toBeUndefined();
    expect(solo.settings.title).toBe("S");
  });
});

describe("pageValueSchema", () => {
  it("refuses a site page with nothing after its front matter, unless it hides the page", () => {
    const about = pageValueSchema("site-pages/about.md");
    expect(about.safeParse("---\ntitle: About\n---\n").success).toBe(false);
    expect(about.safeParse("---\ntitle: About\n---\n  \n").success).toBe(false);
    expect(about.safeParse("---\nhide: true\n---\n").success).toBe(true);
    expect(about.safeParse("---\ntitle: About\n---\nOur story.").success).toBe(true);
    expect(about.safeParse(null).success).toBe(true);
  });

  it("refuses a settings page that doesn't read, with the reader's error, and takes null", () => {
    const notifications = pageValueSchema("site-pages/notifications.yaml");
    const missingSwitch = notifications.safeParse(
      "groups:\n  - settings:\n      - key: likes\n        label: Likes\n",
    );
    expect(missingSwitch.success).toBe(false);
    expect(missingSwitch.error?.issues[0]?.message).toMatch(/^Line 3/);

    const bad = notifications.safeParse("title: [Notifications\n");
    expect(bad.error?.issues[0]?.message).toMatch(/^Line \d+/);

    expect(notifications.safeParse("hide: true\n").success).toBe(true);
    expect(
      notifications.safeParse(
        "groups:\n  - settings:\n      - key: likes\n        label: Likes\n        switch: true\n",
      ).success,
    ).toBe(true);
    expect(notifications.safeParse(null).success).toBe(true);
  });

  it("reads a preview page's file with the preview page's schema, by its key", () => {
    const marketplace = pageValueSchema("site-pages/marketplace.yaml");
    expect(
      marketplace.safeParse("title: Swap shop\nbanner: null\nactions: [Ask]\nnotice: Not yet.\n")
        .success,
    ).toBe(true);
    expect(marketplace.safeParse("hide: true\n").success).toBe(true);
    expect(marketplace.safeParse(null).success).toBe(true);
    const noActions = marketplace.safeParse("title: Swap shop\nnotice: Not yet.\n");
    expect(noActions.success).toBe(false);
    expect(noActions.error?.issues[0]?.message).toContain("actions");
    // A settings page's file isn't a preview page's.
    expect(pageValueSchema("site-pages/events.b.yaml").safeParse("groups: []\n").success).toBe(
      false,
    );
  });

  it("reads the debrief as a written page", () => {
    const debrief = pageValueSchema("site-pages/debrief.md");
    expect(debrief.safeParse("Those settings were part of the study.").success).toBe(true);
    expect(debrief.safeParse("---\ntitle: Debrief\n---\n").success).toBe(false);
    // Only debriefInSurvey leaves it out.
    expect(debrief.safeParse("---\nhide: true\n---\n").success).toBe(false);
  });

  it("leaves other pages' front matter alone", () => {
    expect(pageValueSchema("pages/rules.md").safeParse("---\ntitle: Rules\n---\n").success).toBe(
      true,
    );
  });
});
