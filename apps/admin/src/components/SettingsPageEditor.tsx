import { readSettingsPageFile, writeSettingsPageFile } from "@truman3/core";
import { useEffect } from "react";
import type { useDraftPresence } from "../pages/DraftPage.tsx";
import {
  choicesOf,
  type Editing,
  type EditingSetting,
  freshKey,
  fromEditing,
  moved,
  problemWith,
  toEditing,
} from "../settings-page-editing.ts";
import { SaveBar, useEdit, useSaver } from "./SaveBar.tsx";

type Others = ReturnType<typeof useDraftPresence>;

const input = "rounded border border-stone-300 px-2 py-1.5 text-sm disabled:bg-stone-100";
const smallButton = "rounded border border-stone-300 px-2 py-1 text-xs disabled:opacity-40";

/**
 * A settings page: its title, and groups of switches and choices, edited as a form and saved as
 * the page's YAML file. `fallback`, such as the default, shows until someone saves one of its own.
 */
export function SettingsPageEditor({
  draftId,
  pageKey,
  page,
  emptyRevision = 0,
  fallback,
  canEdit,
  others,
  onFocus,
  onUnsaved,
}: {
  draftId: string;
  pageKey: string;
  page: { revision: number; text: string } | undefined;
  emptyRevision?: number;
  fallback: string;
  canEdit: boolean;
  others: Others;
  onFocus: (section: string) => void;
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const section = `page:${pageKey}`;
  const read = readSettingsPageFile(page?.text ?? fallback);
  const edit = useEdit<Editing>({
    revision: page?.revision ?? emptyRevision,
    value: "page" in read ? toEditing(read.page) : { title: "", groups: [] },
  });
  const save = useSaver(draftId, section, edit.reset);
  const unsaved = edit.dirty || edit.overtaken;
  useEffect(() => onUnsaved?.(unsaved), [onUnsaved, unsaved]);
  const editors = others.filter((person) => person.section === section);
  const disabled = !canEdit || save.isPending;
  const value = edit.value;

  if ("error" in read) {
    return (
      <p role="alert" className="text-sm text-rose-700">
        This page's file can't be read: {read.error} Use the default to start again, or fix the file
        and load the study again.
      </p>
    );
  }

  const setGroup = (index: number, group: Editing["groups"][number]) =>
    edit.set({ ...value, groups: value.groups.map((old, at) => (at === index ? group : old)) });
  const setSetting = (g: number, s: number, setting: EditingSetting) => {
    const group = value.groups[g];
    if (!group) return;
    setGroup(g, {
      ...group,
      settings: group.settings.map((old, at) => (at === s ? setting : old)),
    });
  };

  return (
    <div className="space-y-3" onFocusCapture={() => onFocus(section)}>
      {editors.length > 0 && (
        <p className="inline-block rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-900">
          {editors.map((person) => person.name).join(", ")} editing this
        </p>
      )}
      <label className="flex flex-col gap-1 text-sm font-medium">
        Title
        <input
          disabled={disabled}
          value={value.title}
          onChange={(event) => edit.set({ ...value, title: event.target.value })}
          className={input}
        />
      </label>
      <p className="text-xs text-stone-600">
        A participant's choices are remembered and recorded, and change nothing else on the site.
        {" {site} stands for the site's name."}
      </p>
      {value.groups.map((group, g) => {
        const groupName = group.title.trim() || `Group ${g + 1}`;
        return (
          <fieldset
            // Groups have no key of their own; they're edited where they are.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={g}
            aria-label={`Group ${groupName}`}
            className="space-y-3 rounded border border-stone-200 p-3"
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex min-w-48 flex-1 flex-col gap-1 text-sm font-medium">
                <span>
                  Group title <span className="font-normal text-stone-600">(optional)</span>
                </span>
                <input
                  disabled={disabled}
                  value={group.title}
                  onChange={(event) => setGroup(g, { ...group, title: event.target.value })}
                  className={input}
                />
              </label>
              {canEdit && (
                <span className="flex gap-1">
                  <button
                    type="button"
                    disabled={disabled || g === 0}
                    onClick={() => edit.set({ ...value, groups: moved(value.groups, g, -1) })}
                    className={smallButton}
                  >
                    Up<span className="sr-only"> {groupName}</span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled || g === value.groups.length - 1}
                    onClick={() => edit.set({ ...value, groups: moved(value.groups, g, 1) })}
                    className={smallButton}
                  >
                    Down<span className="sr-only"> {groupName}</span>
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      edit.set({ ...value, groups: value.groups.filter((_, at) => at !== g) })
                    }
                    className={smallButton}
                  >
                    Remove group<span className="sr-only"> {groupName}</span>
                  </button>
                </span>
              )}
            </div>
            <ol className="space-y-3">
              {group.settings.map((setting, s) => (
                <SettingFields
                  // biome-ignore lint/suspicious/noArrayIndexKey: a new setting's key changes as it's typed
                  key={s}
                  setting={setting}
                  disabled={disabled}
                  canEdit={canEdit}
                  first={s === 0}
                  last={s === group.settings.length - 1}
                  onChange={(next) => setSetting(g, s, next)}
                  onMove={(by) => setGroup(g, { ...group, settings: moved(group.settings, s, by) })}
                  onRemove={() =>
                    setGroup(g, {
                      ...group,
                      settings: group.settings.filter((_, at) => at !== s),
                    })
                  }
                />
              ))}
            </ol>
            {canEdit && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  setGroup(g, {
                    ...group,
                    settings: [
                      ...group.settings,
                      {
                        key: freshKey(value),
                        label: "",
                        hint: "",
                        kind: "switch",
                        default: false,
                        isNew: true,
                      },
                    ],
                  })
                }
                className="btn btn-sm"
              >
                Add a setting<span className="sr-only"> to {groupName}</span>
              </button>
            )}
          </fieldset>
        );
      })}
      {canEdit && (
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            edit.set({
              ...value,
              groups: [
                ...value.groups,
                {
                  title: "",
                  settings: [
                    {
                      key: freshKey(value),
                      label: "",
                      hint: "",
                      kind: "switch",
                      default: false,
                      isNew: true,
                    },
                  ],
                },
              ],
            })
          }
          className="btn btn-sm"
        >
          Add a group
        </button>
      )}
      {canEdit && unsaved && (
        <SaveBar
          dirty={edit.dirty}
          overtaken={edit.overtaken}
          saving={save.isPending}
          error={save.error}
          problem={problemWith(value)}
          onSave={() =>
            save.mutate({
              value: writeSettingsPageFile(fromEditing(value)),
              baseRevision: edit.base,
            })
          }
          onDiscard={() => {
            save.reset();
            edit.reset();
          }}
        />
      )}
    </div>
  );
}

function SettingFields({
  setting,
  disabled,
  canEdit,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  setting: EditingSetting;
  disabled: boolean;
  canEdit: boolean;
  first: boolean;
  last: boolean;
  onChange: (setting: EditingSetting) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const name = setting.label.trim() || "new setting";
  const choices = setting.kind === "choice" ? choicesOf(setting.options) : [];
  return (
    <li>
      <fieldset
        aria-label={`Setting ${setting.key}`}
        className="grid grid-cols-1 gap-2 rounded bg-stone-50 p-3 sm:grid-cols-2"
      >
        <label className="flex flex-col gap-1 text-sm font-medium">
          Label
          <input
            disabled={disabled}
            value={setting.label}
            onChange={(event) => onChange({ ...setting, label: event.target.value })}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Key
          <input
            // Choices are recorded and kept by key, so only a setting not saved yet can change it.
            disabled={disabled || !setting.isNew}
            value={setting.key}
            onChange={(event) => onChange({ ...setting, key: event.target.value })}
            className={`${input} font-mono`}
          />
          <span className="text-xs font-normal text-stone-600">
            {setting.isNew
              ? "What the data calls it. It can't change once saved."
              : "What the data calls it. It can't change."}
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
          <span>
            Hint <span className="font-normal text-stone-600">(optional)</span>
          </span>
          <input
            disabled={disabled}
            value={setting.hint}
            onChange={(event) => onChange({ ...setting, hint: event.target.value })}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          Kind
          <select
            disabled={disabled}
            value={setting.kind}
            onChange={(event) => {
              const common = { key: setting.key, label: setting.label, hint: setting.hint };
              const isNew = setting.isNew ? { isNew: true as const } : {};
              onChange(
                event.target.value === "switch"
                  ? { ...common, ...isNew, kind: "switch", default: false }
                  : { ...common, ...isNew, kind: "choice", options: "", default: "" },
              );
            }}
            className={input}
          >
            <option value="switch">A switch, on or off</option>
            <option value="choice">A choice from a list</option>
          </select>
        </label>
        {setting.kind === "switch" ? (
          <label className="flex items-center gap-2 self-end text-sm font-medium">
            <input
              type="checkbox"
              disabled={disabled}
              checked={setting.default}
              onChange={(event) => onChange({ ...setting, default: event.target.checked })}
            />
            On at the start
          </label>
        ) : (
          <label className="flex flex-col gap-1 text-sm font-medium">
            Starts on
            <select
              disabled={disabled || choices.length === 0}
              value={choices.includes(setting.default) ? setting.default : (choices[0] ?? "")}
              onChange={(event) => onChange({ ...setting, default: event.target.value })}
              className={input}
            >
              {choices.map((choice) => (
                <option key={choice}>{choice}</option>
              ))}
            </select>
          </label>
        )}
        {setting.kind === "choice" && (
          <label className="flex flex-col gap-1 text-sm font-medium sm:col-span-2">
            Choices, one on each line
            <textarea
              rows={Math.max(3, setting.options.split("\n").length)}
              disabled={disabled}
              value={setting.options}
              onChange={(event) => onChange({ ...setting, options: event.target.value })}
              className={input}
            />
          </label>
        )}
        {canEdit && (
          <span className="flex flex-wrap gap-1 sm:col-span-2">
            <button
              type="button"
              disabled={disabled || first}
              onClick={() => onMove(-1)}
              className={smallButton}
            >
              Up<span className="sr-only"> {name}</span>
            </button>
            <button
              type="button"
              disabled={disabled || last}
              onClick={() => onMove(1)}
              className={smallButton}
            >
              Down<span className="sr-only"> {name}</span>
            </button>
            <button type="button" disabled={disabled} onClick={onRemove} className={smallButton}>
              Remove<span className="sr-only"> {name}</span>
            </button>
          </span>
        )}
      </fieldset>
    </li>
  );
}
