import {
  DEFAULT_PREVIEW_BANNER,
  fillFeatureName,
  MAX_PREVIEW_ACTION,
  readPreviewPageFile,
  writePreviewPageFile,
} from "@truman3/core";
import { useEffect } from "react";
import type { useDraftPresence } from "../pages/DraftPage.tsx";
import {
  AREA_BANNER,
  type Editing,
  fromEditing,
  problemWith,
  toEditing,
} from "../preview-page-editing.ts";
import { SaveBar, useEdit, useSaver } from "./SaveBar.tsx";

type Others = ReturnType<typeof useDraftPresence>;

const input = "rounded border border-stone-300 px-2 py-1.5 text-sm disabled:bg-stone-100";

/**
 * A preview page's words: its title, the banner across the top, the one or two buttons on an
 * item's view, and what pressing one says. Edited as a form and saved as the page's YAML file, as
 * a settings page is. `fallback`, such as the default, shows until someone saves one of its own.
 */
export function PreviewPageEditor({
  draftId,
  pageKey,
  previewKey,
  defaultTitle,
  page,
  emptyRevision = 0,
  fallback,
  canEdit,
  others,
  onFocus,
  onUnsaved,
}: {
  draftId: string;
  /** The page's file, such as site-pages/marketplace.treatment.yaml. */
  pageKey: string;
  /** The preview page, such as marketplace. */
  previewKey: string;
  /** The title the page has without one of its own. */
  defaultTitle: string;
  page: { revision: number; text: string } | undefined;
  emptyRevision?: number;
  fallback: string;
  canEdit: boolean;
  others: Others;
  onFocus: (section: string) => void;
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const section = `page:${pageKey}`;
  const read = readPreviewPageFile(page?.text ?? fallback);
  const edit = useEdit<Editing>({
    revision: page?.revision ?? emptyRevision,
    value:
      "page" in read
        ? toEditing(read.page, previewKey)
        : { title: "", banner: "default", ownBanner: "", first: "", second: "", notice: "" },
  });
  const save = useSaver(draftId, section, edit.reset);
  const unsaved = edit.dirty || edit.overtaken;
  useEffect(() => onUnsaved?.(unsaved), [onUnsaved, unsaved]);
  const editors = others.filter((person) => person.section === section);
  const disabled = !canEdit || save.isPending;
  const value = edit.value;
  const title = value.title.trim() || defaultTitle;

  if ("error" in read) {
    return (
      <p role="alert" className="text-sm text-rose-700">
        This page's file can't be read: {read.error} Use the default to start again, or fix the file
        and load the study again.
      </p>
    );
  }

  const choices: { key: Editing["banner"]; label: string }[] = [
    { key: "default", label: fillFeatureName(DEFAULT_PREVIEW_BANNER, title) },
    { key: "area", label: AREA_BANNER },
    { key: "own", label: "Your own" },
    { key: "none", label: "No banner" },
  ];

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
          maxLength={80}
          placeholder={defaultTitle}
          onChange={(event) => edit.set({ ...value, title: event.target.value })}
          className={input}
        />
      </label>
      <fieldset className="space-y-1.5 text-sm">
        <legend className="font-medium">Banner</legend>
        {choices.map((choice) => (
          <label key={choice.key} className="flex items-start gap-2">
            <input
              type="radio"
              name={`${pageKey}-banner`}
              disabled={disabled}
              checked={value.banner === choice.key}
              onChange={() => edit.set({ ...value, banner: choice.key })}
              className="mt-1"
            />
            <span className="min-w-0 break-words">
              {choice.label}
              {choice.key === "default" && <span className="text-stone-600"> (the default)</span>}
            </span>
          </label>
        ))}
        {value.banner === "own" && (
          <label className="flex flex-col gap-1 pl-6 font-medium">
            Your banner
            <input
              disabled={disabled}
              value={value.ownBanner}
              maxLength={160}
              onChange={(event) => edit.set({ ...value, ownBanner: event.target.value })}
              className={input}
            />
          </label>
        )}
      </fieldset>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm font-medium">
          Button
          <input
            disabled={disabled}
            value={value.first}
            maxLength={MAX_PREVIEW_ACTION}
            onChange={(event) => edit.set({ ...value, first: event.target.value })}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium">
          <span>
            Second button <span className="font-normal text-stone-600">(optional)</span>
          </span>
          <input
            disabled={disabled}
            value={value.second}
            maxLength={MAX_PREVIEW_ACTION}
            onChange={(event) => edit.set({ ...value, second: event.target.value })}
            className={input}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1 text-sm font-medium">
        What pressing a button says
        <input
          disabled={disabled}
          value={value.notice}
          maxLength={200}
          onChange={(event) => edit.set({ ...value, notice: event.target.value })}
          className={input}
        />
      </label>
      <p className="text-xs text-stone-600">
        Nothing on a preview page works: buttons only show the notice, and every press is recorded.
        {" {site} stands for the site's name."}
      </p>
      {canEdit && unsaved && (
        <SaveBar
          dirty={edit.dirty}
          overtaken={edit.overtaken}
          saving={save.isPending}
          error={save.error}
          problem={problemWith(value)}
          onSave={() =>
            save.mutate({
              value: writePreviewPageFile(fromEditing(value)),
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
