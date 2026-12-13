import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useId, useState } from "react";
import { send } from "../api.ts";
import { useLeaveWarning } from "./PageHead.tsx";

const smallButton = "rounded border border-stone-300 px-2 py-1 text-xs disabled:opacity-40";

/** Holds someone's unsaved edit. Until they make one, it follows what's saved, including others' changes. */
export function useEdit<T>(saved: { revision: number; value: T }) {
  const [edit, setEdit] = useState<{ value: T; base: number } | null>(null);
  const value = edit?.value ?? saved.value;
  return {
    value,
    set: (next: T) => setEdit({ value: next, base: edit?.base ?? saved.revision }),
    base: edit?.base ?? saved.revision,
    dirty: edit !== null && JSON.stringify(edit.value) !== JSON.stringify(saved.value),
    // They've got unsaved work, and someone has saved over the version it started from.
    overtaken: edit !== null && edit.base !== saved.revision,
    reset: () => setEdit(null),
  };
}

/** Saves one section of a draft's settings, or one page, then follows what's saved. */
export function useSaver(draftId: string, section: string, onSaved: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { value: unknown; baseRevision: number; renames?: object }) =>
      send("PUT", `/admin/drafts/${draftId}/settings`, { section, ...body }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["draft", draftId] });
      onSaved();
    },
  });
}

/**
 * Each save bar says here whether it has unsaved edits, so the page can ask before someone leaves
 * with any.
 */
export const ReportUnsaved = createContext<(key: string, unsaved: boolean) => void>(() => {});

/**
 * For a page of save bars: what to give `ReportUnsaved`, and asking before someone leaves while any
 * of them has unsaved edits.
 */
export function useUnsavedReports() {
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const report = useCallback(
    (key: string, isUnsaved: boolean) =>
      setUnsaved((keys) =>
        isUnsaved
          ? keys.includes(key)
            ? keys
            : [...keys, key]
          : keys.includes(key)
            ? keys.filter((other) => other !== key)
            : keys,
      ),
    [],
  );
  useLeaveWarning(unsaved.length > 0);
  return report;
}

export function SaveBar({
  dirty,
  overtaken,
  saving,
  error,
  problem,
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  overtaken: boolean;
  saving: boolean;
  error: Error | null;
  problem?: string | null | undefined;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const report = useContext(ReportUnsaved);
  const key = useId();
  // Once Save is pressed, leaving doesn't stop the save, so it doesn't need to ask.
  const unsaved = dirty && !saving;
  useEffect(() => {
    report(key, unsaved);
    return () => report(key, false);
  }, [report, key, unsaved]);

  return (
    // With unsaved edits it stays at the bottom of the screen, so it can be found from the top of
    // a long section.
    <div
      className={`space-y-2 border-t border-stone-200 pt-3 ${
        dirty || overtaken
          ? "sticky bottom-0 z-10 bg-white pb-3 shadow-[0_-6px_8px_-6px_rgb(0_0_0/0.15)]"
          : ""
      }`}
    >
      {dirty && !overtaken && (
        <p className="text-sm font-medium text-amber-800">This section has unsaved changes.</p>
      )}
      {overtaken && (
        <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-900">
          Someone else saved this while you were editing it. Discard your changes to see theirs.
        </p>
      )}
      {!overtaken && (problem || error) && (
        <p role="alert" className="text-sm text-rose-700">
          {problem ?? error?.message}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={!dirty || saving || overtaken || Boolean(problem)}
          onClick={(event) => {
            event.preventDefault();
            onSave();
          }}
          className="btn btn-primary"
        >
          {/* Says so while it saves, so "Save changes" greyed out means saved, for a test as for a person. */}
          {saving ? "Saving…" : "Save changes"}
        </button>
        {(dirty || overtaken) && (
          <button type="button" onClick={onDiscard} className={smallButton}>
            Discard
          </button>
        )}
      </div>
    </div>
  );
}
