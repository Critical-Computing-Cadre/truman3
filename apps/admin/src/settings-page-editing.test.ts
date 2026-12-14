import { defaultSettingsPage, readSettingsPageFile, writeSettingsPageFile } from "@truman3/core";
import { describe, expect, it } from "vitest";
import {
  type Editing,
  freshKey,
  fromEditing,
  moved,
  problemWith,
  toEditing,
} from "./settings-page-editing.ts";

const notifications = defaultSettingsPage("short-posts", "notifications");

describe("editing a settings page as a form", () => {
  it("gives back the same page when nothing is changed", () => {
    expect(fromEditing(toEditing(notifications))).toEqual(notifications);
  });

  it("writes a file the page's own checks accept", () => {
    const file = writeSettingsPageFile(fromEditing(toEditing(notifications)));
    expect(readSettingsPageFile(file)).toEqual({ page: notifications });
  });

  it("leaves out an empty title, group title, or hint", () => {
    const editing: Editing = {
      title: " ",
      groups: [
        {
          title: "",
          settings: [{ key: "likes", label: " Likes ", hint: "  ", kind: "switch", default: true }],
        },
      ],
    };
    expect(fromEditing(editing)).toEqual({
      title: null,
      hide: false,
      groups: [
        {
          title: null,
          settings: [{ key: "likes", label: "Likes", hint: null, kind: "switch", default: true }],
        },
      ],
    });
  });

  it("reads choices a line each, skipping blank lines, and starts on the first if the default went", () => {
    const editing: Editing = {
      title: "Privacy",
      groups: [
        {
          title: "",
          settings: [
            {
              key: "who",
              label: "Who can message you",
              hint: "",
              kind: "choice",
              options: "Everyone\n\n No one \n",
              default: "People you follow",
            },
          ],
        },
      ],
    };
    expect(fromEditing(editing).groups[0]?.settings[0]).toEqual({
      key: "who",
      label: "Who can message you",
      hint: null,
      kind: "choice",
      options: ["Everyone", "No one"],
      default: "Everyone",
    });
  });
});

describe("what has to be fixed before saving", () => {
  const one = (setting: Partial<Editing["groups"][number]["settings"][number]>): Editing => ({
    title: "Page",
    groups: [
      {
        title: "",
        settings: [
          {
            key: "a",
            label: "A",
            hint: "",
            kind: "switch",
            default: false,
            ...setting,
          } as Editing["groups"][number]["settings"][number],
        ],
      },
    ],
  });

  it("nothing, for the default", () => {
    expect(problemWith(toEditing(notifications))).toBeNull();
  });

  it("a setting with no label", () => {
    expect(problemWith(one({ label: " " }))).toBe("Each setting needs a label.");
  });

  it("a key that isn't lowercase letters, numbers, dashes, and underscores", () => {
    expect(problemWith(one({ key: "Not OK" }))).toContain("lowercase letters");
  });

  it("two settings with one key", () => {
    const editing = one({});
    editing.groups[0]?.settings.push({
      key: "a",
      label: "B",
      hint: "",
      kind: "switch",
      default: true,
    });
    expect(problemWith(editing)).toContain('has the key "a"');
  });

  it("a choice with fewer than 2 choices, or one listed twice", () => {
    expect(problemWith(one({ kind: "choice", options: "Only", default: "" }))).toContain(
      "2 to 8 choices",
    );
    expect(problemWith(one({ kind: "choice", options: "Yes\nYes", default: "" }))).toContain(
      "listed twice",
    );
  });

  it("a group with no settings", () => {
    expect(problemWith({ title: "Page", groups: [{ title: "Empty", settings: [] }] })).toContain(
      "Each group needs a setting",
    );
  });

  it("anything else the file's checks catch, such as a label that's too long", () => {
    expect(problemWith(one({ label: "x".repeat(81) }))).toContain("label");
  });
});

describe("adding and moving settings", () => {
  it("gives a new setting a key no setting on the page has", () => {
    const editing = toEditing(notifications);
    editing.groups[0]?.settings.push({
      key: "setting-1",
      label: "New",
      hint: "",
      kind: "switch",
      default: false,
    });
    expect(freshKey(editing)).toBe("setting-2");
  });

  it("moves an item up or down one place", () => {
    expect(moved(["a", "b", "c"], 1, -1)).toEqual(["b", "a", "c"]);
    expect(moved(["a", "b", "c"], 1, 1)).toEqual(["a", "c", "b"]);
  });
});
