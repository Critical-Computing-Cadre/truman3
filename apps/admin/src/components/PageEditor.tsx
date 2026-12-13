import { fillSiteName, readSitePageFile, writeSitePageFile } from "@truman3/core";
import { useEffect, useState } from "react";
import Markdown from "react-markdown";
import type { useDraftPresence } from "../pages/DraftPage.tsx";
import { SaveBar, useEdit, useSaver } from "./SaveBar.tsx";

type Others = ReturnType<typeof useDraftPresence>;

const input = "rounded border border-stone-300 px-2 py-1.5 text-sm disabled:bg-stone-100";
const smallButton = "rounded border border-stone-300 px-2 py-1 text-xs disabled:opacity-40";

/** A page as it's edited: a written site page has a title of its own, and other pages don't. */
interface Editing {
  title: string;
  text: string;
}

/**
 * The text of a consent or other page, saved on its own. A written site page (`titled`) also has a
 * title, kept in the file's front matter, and shows `fallback`, such as the catalog's default, until
 * someone saves one of its own.
 */
export function PageEditor({
  draftId,
  pageKey,
  page,
  emptyRevision = 0,
  fallback = "",
  titled = false,
  siteName,
  canEdit,
  others,
  onFocus,
  onUnsaved,
}: {
  draftId: string;
  pageKey: string;
  page: { revision: number; text: string } | undefined;
  /** The revision to save against when there's no page, as after one was taken out. */
  emptyRevision?: number;
  /** The file shown until there's a page. */
  fallback?: string;
  titled?: boolean;
  /** Put in for `{site}` when it's seen as participants will. */
  siteName?: string;
  canEdit: boolean;
  others: Others;
  onFocus: (section: string) => void;
  /** Told whether there's text that isn't saved, for what would replace it. */
  onUnsaved?: (unsaved: boolean) => void;
}) {
  const section = `page:${pageKey}`;
  const read = (file: string): Editing => {
    if (!titled) return { title: "", text: file };
    const { title, text } = readSitePageFile(file);
    return { title: title ?? "", text };
  };
  const write = ({ title, text }: Editing) =>
    titled ? writeSitePageFile({ title: title.trim() || null, hide: false, text }) : text;
  const edit = useEdit({
    revision: page?.revision ?? emptyRevision,
    value: read(page?.text ?? fallback),
  });
  const save = useSaver(draftId, section, edit.reset);
  const unsaved = edit.dirty || edit.overtaken;
  useEffect(() => onUnsaved?.(unsaved), [onUnsaved, unsaved]);
  const [previewing, setPreviewing] = useState(false);
  const editors = others.filter((person) => person.section === section);
  const filled = (text: string) => (siteName === undefined ? text : fillSiteName(text, siteName));

  return (
    <div className="space-y-2" onFocusCapture={() => onFocus(section)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{titled ? "Page" : "Page text"}</span>
        <button type="button" onClick={() => setPreviewing(!previewing)} className={smallButton}>
          {previewing ? "Edit the text" : "See it as participants will"}
        </button>
      </div>
      {editors.length > 0 && (
        <p className="inline-block rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-900">
          {editors.map((person) => person.name).join(", ")} editing this
        </p>
      )}
      {previewing ? (
        <div className="prose-page rounded border border-stone-200 p-3 text-sm">
          {titled && edit.value.title && <h1>{filled(edit.value.title)}</h1>}
          <Markdown>{filled(edit.value.text)}</Markdown>
        </div>
      ) : (
        <>
          {titled && (
            <label className="flex flex-col gap-1 text-sm font-medium">
              Title
              <input
                disabled={!canEdit || save.isPending}
                value={edit.value.title}
                onChange={(event) => edit.set({ ...edit.value, title: event.target.value })}
                className={input}
              />
            </label>
          )}
          <textarea
            aria-label="Page text"
            rows={8}
            disabled={!canEdit || save.isPending}
            value={edit.value.text}
            onChange={(event) => edit.set({ ...edit.value, text: event.target.value })}
            className={`${input} w-full font-mono`}
          />
          <span className="text-xs font-normal text-stone-600">
            # makes a heading, and **bold** makes bold text.
            {titled && " {site} stands for the site's name."}
          </span>
        </>
      )}
      {canEdit && (edit.dirty || edit.overtaken) && (
        <SaveBar
          dirty={edit.dirty}
          overtaken={edit.overtaken}
          saving={save.isPending}
          error={save.error}
          problem={edit.value.text.trim() === "" ? "A page can't be empty." : null}
          onSave={() => save.mutate({ value: write(edit.value), baseRevision: edit.base })}
          onDiscard={() => {
            save.reset();
            edit.reset();
          }}
        />
      )}
    </div>
  );
}
