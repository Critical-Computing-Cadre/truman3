import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId } from "react";
import { type DraftInfo, get } from "../api.ts";

/**
 * The top of every signed-in page, so each one starts in the same place and reads the same way:
 * where it sits (`crumbs`), its name, whether changes are saved, what can be done here, and a line
 * on what the page is for.
 */
export function PageHead({
  crumbs,
  title,
  status,
  actions,
  intro,
}: {
  crumbs?: ReactNode;
  title: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  intro?: ReactNode;
}) {
  return (
    <div className="space-y-2">
      {crumbs && <Crumbs>{crumbs}</Crumbs>}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold">{title}</h1>
        {status}
        {actions}
      </div>
      {intro && <div className="text-sm text-stone-600">{intro}</div>}
    </div>
  );
}

/** Where a page sits, above its heading. For pages whose heading has buttons of its own. */
export function Crumbs({ children }: { children: ReactNode }) {
  return (
    <nav aria-label="Where you are" className="text-sm text-stone-600">
      {children}
    </nav>
  );
}

const SEPARATOR = (
  <span aria-hidden="true" className="px-1.5 text-stone-400">
    ›
  </span>
);

/** Studies › the study, for a page of a study that's running, like Monitor or Recruit. */
export function StudyCrumbs({ title }: { title: ReactNode }) {
  return (
    <ol className="flex flex-wrap items-center">
      <li>
        <Link to="/" className="underline-offset-2 hover:underline">
          Studies
        </Link>
      </li>
      <li className="flex items-center">
        {SEPARATOR}
        <span className="font-medium text-stone-800">{title}</span>
      </li>
    </ol>
  );
}

/** Studies › the draft, with whether it's still a draft, for a page of a study being built. */
export function DraftCrumbs({ draftId }: { draftId: string }) {
  // The same request the menu makes, so it's shared.
  const info = useQuery({
    queryKey: ["draft", draftId, "info"],
    queryFn: () => get<DraftInfo>(`/admin/drafts/${draftId}`),
  });
  return (
    <ol className="flex flex-wrap items-center gap-y-1">
      <li>
        <Link to="/" className="underline-offset-2 hover:underline">
          Studies
        </Link>
      </li>
      <li className="flex items-center">
        {SEPARATOR}
        <Link
          to="/drafts/$draftId"
          params={{ draftId }}
          className="font-medium text-stone-800 underline-offset-2 hover:underline"
        >
          {info.data?.title ?? "This study"}
        </Link>
      </li>
      {info.data && (
        <li className="ml-2">
          <span className={`badge ${info.data.closed ? "" : "badge-wait"}`}>
            {info.data.closed ? "Saved as a version" : "Draft"}
          </span>
        </li>
      )}
    </ol>
  );
}

/** Pages with unsaved changes right now, by a key of each one's own. */
const unsavedPages = new Set<string>();

/** Whether any page has changes that aren't saved. */
export function hasUnsavedChanges() {
  return unsavedPages.size > 0;
}

export const LEAVE_QUESTION = "You have changes that aren't saved. Leave without saving them?";

/**
 * Asks before leaving a page with changes that haven't been saved: by a link in the app (the frame
 * asks, see Shell.tsx) or by closing or reloading the tab (the browser asks). Pages that save as
 * they go don't need it. The router's own blocker isn't used: while one was set, the browser's Back
 * button went to the wrong page, even after the changes were saved (ADR 127).
 */
export function useLeaveWarning(unsaved: boolean) {
  const key = useId();
  useEffect(() => {
    if (!unsaved) {
      return;
    }
    unsavedPages.add(key);
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => {
      unsavedPages.delete(key);
      window.removeEventListener("beforeunload", ask);
    };
  }, [key, unsaved]);
}

/**
 * Whether a page with a Save button has anything unsaved. It's the counterpart of SaveStatus, for
 * pages that don't save as you go.
 */
export function UnsavedStatus({
  unsaved,
  saving,
  nothingSaved = false,
}: {
  unsaved: boolean;
  saving: boolean;
  /** Nothing's been saved yet, as when a page shows an example to start from. */
  nothingSaved?: boolean;
}) {
  const warn = !saving && (unsaved || nothingSaved);
  return (
    <span
      role="status"
      data-testid="save-status"
      className={`text-xs ${warn ? "font-medium text-amber-800" : "text-stone-600"}`}
    >
      {saving
        ? "Saving..."
        : unsaved
          ? "Unsaved changes"
          : nothingSaved
            ? "Not saved yet"
            : "Saved"}
    </span>
  );
}
