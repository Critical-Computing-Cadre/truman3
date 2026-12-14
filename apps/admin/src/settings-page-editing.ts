import {
  keySchema,
  readSettingsPageFile,
  type Setting,
  type SettingsPage,
  writeSettingsPageFile,
} from "@truman3/core";

// A settings page as the builder edits it (SettingsPageEditor), and back to a file.

/**
 * A setting as it's being edited. Choices are kept as typed, a line each, so a blank line being
 * written isn't lost; `isNew` is a setting added here and not saved yet, the only kind whose key
 * can change, since a participant's choice is kept by its setting's key.
 */
export type EditingSetting = {
  key: string;
  label: string;
  hint: string;
  isNew?: true;
} & ({ kind: "switch"; default: boolean } | { kind: "choice"; options: string; default: string });

export type Editing = {
  title: string;
  groups: { title: string; settings: EditingSetting[] }[];
};

export function toEditing(page: SettingsPage): Editing {
  return {
    title: page.title ?? "",
    groups: page.groups.map((group) => ({
      title: group.title ?? "",
      settings: group.settings.map((setting) => ({
        key: setting.key,
        label: setting.label,
        hint: setting.hint ?? "",
        ...(setting.kind === "switch"
          ? { kind: "switch" as const, default: setting.default }
          : {
              kind: "choice" as const,
              options: setting.options.join("\n"),
              default: setting.default,
            }),
      })),
    })),
  };
}

/** The choices written so far, without blank lines. */
export const choicesOf = (options: string) =>
  options
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

export function fromEditing(editing: Editing): SettingsPage {
  return {
    title: editing.title.trim() === "" ? null : editing.title.trim(),
    hide: false,
    groups: editing.groups.map((group) => ({
      title: group.title.trim() === "" ? null : group.title.trim(),
      settings: group.settings.map((setting): Setting => {
        const common = {
          key: setting.key.trim(),
          label: setting.label.trim(),
          hint: setting.hint.trim() === "" ? null : setting.hint.trim(),
        };
        if (setting.kind === "switch")
          return { ...common, kind: "switch", default: setting.default };
        const options = choicesOf(setting.options);
        const start = options.includes(setting.default) ? setting.default : (options[0] ?? "");
        return { ...common, kind: "choice", options, default: start };
      }),
    })),
  };
}

/** What has to be fixed before the page can be saved, in words, or null. */
export function problemWith(editing: Editing): string | null {
  const keys = new Set<string>();
  for (const group of editing.groups) {
    if (group.settings.length === 0)
      return "Each group needs a setting. Add one, or remove the group.";
    for (const setting of group.settings) {
      const name = setting.label.trim() || "A new setting";
      if (setting.label.trim() === "") return "Each setting needs a label.";
      if (!keySchema.safeParse(setting.key.trim()).success) {
        return `${name}: its key can use only lowercase letters, numbers, dashes, and underscores.`;
      }
      if (keys.has(setting.key.trim())) {
        return `${name}: another setting on this page has the key "${setting.key.trim()}".`;
      }
      keys.add(setting.key.trim());
      if (setting.kind === "choice") {
        const options = choicesOf(setting.options);
        if (options.length < 2 || options.length > 8) return `${name}: write 2 to 8 choices.`;
        if (new Set(options).size !== options.length) return `${name}: a choice is listed twice.`;
      }
    }
  }
  // Anything else the file's own checks catch, such as a label that's too long.
  const read = readSettingsPageFile(writeSettingsPageFile(fromEditing(editing)));
  return "error" in read ? read.error : null;
}

/** A key no setting on the page has yet. */
export function freshKey(editing: Editing): string {
  const keys = new Set(editing.groups.flatMap((group) => group.settings.map(({ key }) => key)));
  let number = 1;
  while (keys.has(`setting-${number}`)) number += 1;
  return `setting-${number}`;
}

/** Moves an item in a list one place up or down. */
export function moved<T>(items: T[], index: number, by: -1 | 1): T[] {
  const next = [...items];
  const [item] = next.splice(index, 1);
  if (item !== undefined) next.splice(index + by, 0, item);
  return next;
}
