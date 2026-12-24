import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  DECOR_ITEMS,
  DEFAULT_DEBRIEF,
  DEFAULT_TEMPLATE,
  debriefPlace,
  defaultPreviewPage,
  defaultSettingsPage,
  defaultWrittenPage,
  fillSiteName,
  isPreviewPageKey,
  type LayoutKey,
  needsDebrief,
  previewDraftRequest,
  previewPageFile,
  previewPagesFor,
  readPreviewPageFile,
  readSettingsPageFile,
  readSitePageFile,
  SETTINGS_LAYOUT,
  type StudySettings,
  settingsPageFile,
  sitePageFile,
  TEMPLATES,
  type WrittenPageKey,
  writeSettingsPageFile,
  writeSitePageFile,
  writtenPagesFor,
} from "@truman3/core";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { type DraftInfo, type DraftSettings, get, post, type StudySummary } from "../api.ts";
import { PageEditor } from "../components/PageEditor.tsx";
import { DraftCrumbs, mayLeave, PageHead } from "../components/PageHead.tsx";
import { PreviewItems } from "../components/PreviewItems.tsx";
import { PreviewPageEditor } from "../components/PreviewPageEditor.tsx";
import {
  ReportUnsaved,
  SaveBar,
  useEdit,
  useSaver,
  useUnsavedReports,
} from "../components/SaveBar.tsx";
import { SettingsPageEditor } from "../components/SettingsPageEditor.tsx";
import {
  asShown,
  defaultNote,
  fileIn,
  hiddenFile,
  hides,
  type ListedPage,
  pathOf,
  previewFallback,
  settingsToEdit,
  showAgain,
  statusOf,
  switchWarning,
} from "../site-pages-status.ts";
import { type DraftEdits, useDraftEdits, useDraftPresence } from "./DraftPage.tsx";

type Others = ReturnType<typeof useDraftPresence>;

/** A group of pages, a line each. */
const LIST = "card divide-y divide-stone-200";

/** One page in the list, and what's needed to show and edit it. */
interface Listed extends ListedPage {
  title: string;
  /** Where on this kind of site it's opened from. */
  from: string[];
  /** Said in place of where it's opened from, for a page nothing opens, such as the debrief. */
  note?: string;
  /** Said above its editor, when there's more to know than fits on its line. */
  about?: string;
  /** The debrief, which can't be hidden: only `debriefInSurvey` leaves it out. */
  unhideable?: true;
}

interface Context {
  draftId: string;
  settings: DraftSettings;
  conditions: string[];
  siteName: string;
  others: Others;
  onFocus: (section: string) => void;
  /** The draft's items, for preview pages' items, once it's loaded. */
  info: DraftInfo | undefined;
  edits: DraftEdits;
}

const tabId = (id: string, key: string) => `${id}-tab-${key}`;
const panelId = (id: string, key: string) => `${id}-panel-${key}`;

/** One stop for the Tab key: the arrow keys, Home and End move between the tabs, and choose. */
function Tabs({
  id,
  tabs,
  chosen,
  onChoose,
  label,
}: {
  /** Ties each tab to its panel, by `tabId` and `panelId`. */
  id: string;
  tabs: { key: string; label: string }[];
  chosen: string;
  onChoose: (key: string) => void;
  label: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = tabs.findIndex(({ key }) => key === chosen);
    const to = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    const next = to === undefined ? undefined : tabs[to];
    if (to === undefined || !next) {
      return;
    }
    event.preventDefault();
    onChoose(next.key);
    list.current?.querySelectorAll<HTMLElement>("[role='tab']")[to]?.focus();
  };
  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className="flex flex-wrap gap-1 border-b border-stone-200"
    >
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          id={tabId(id, tab.key)}
          aria-controls={panelId(id, tab.key)}
          aria-selected={tab.key === chosen}
          tabIndex={tab.key === chosen ? 0 : -1}
          onClick={() => onChoose(tab.key)}
          className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${
            tab.key === chosen
              ? "border-primary font-semibold text-primary"
              : "border-transparent text-stone-600 hover:text-stone-900"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** A page for everyone (`condition` null) or for one condition: its text, or that it's hidden. */
function PageInCondition({
  page,
  condition,
  context,
}: {
  page: Listed;
  condition: string | null;
  context: Context;
}) {
  const { draftId, settings, siteName, others, onFocus, info, edits } = context;
  const path = pathOf(page, condition);
  const saved = settings.pages[path];
  const revision = saved?.revision ?? settings.removedPages[path] ?? 0;
  // What shows here without a file of its own.
  const inherited = condition === null ? page.fallback : fileIn(page, settings.pages, null);
  const shownFile = saved?.text ?? inherited ?? "";
  const hidden = shownFile !== "" && hides(page, shownFile);
  const save = useSaver(draftId, `page:${path}`, () => {});
  const everyone = condition === null;
  // Hiding or resetting replaces what's being written, so it waits until that's saved or discarded.
  const [unsaved, setUnsaved] = useState(false);

  const quick = (label: string, value: string | null) => (
    <button
      type="button"
      disabled={save.isPending || unsaved}
      onClick={() => save.mutate({ value, baseRevision: revision })}
      className="btn btn-sm"
    >
      {label}
    </button>
  );

  if (saved && hidden) {
    return (
      <div className="space-y-2">
        <p className="text-sm">
          {everyone ? "Hidden in every condition." : "Hidden in this condition."} Nothing on the
          site opens it{everyone ? "" : " here"}.
        </p>
        {settings.canEdit && quick("Show it again", showAgain(page, settings.pages, condition))}
        {save.error && (
          <p role="alert" className="text-sm text-rose-700">
            {save.error.message}
          </p>
        )}
      </div>
    );
  }

  const isDefault =
    page.fallback !== null &&
    (saved === undefined || asShown(saved.text, page) === asShown(page.fallback, page));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <span className="mr-auto">
          {hidden
            ? "Hidden in every condition, from All conditions. Saving a page here shows it in this condition."
            : everyone
              ? page.fallback === null
                ? saved
                  ? "Written by your study."
                  : "Not written yet. Until it is, what opens it says it isn't available."
                : isDefault
                  ? defaultNote(page, info?.previewItems)
                  : "Your own wording."
              : saved
                ? "Different in this condition."
                : page.kind === "preview"
                  ? "The same words as All conditions."
                  : "The same as All conditions."}
        </span>
        {settings.canEdit && (
          <>
            {everyone &&
              saved &&
              !isDefault &&
              page.fallback !== null &&
              quick("Use the default", null)}
            {!everyone && saved && quick("Use the same as all conditions", null)}
            {!hidden &&
              !page.unhideable &&
              (saved || inherited !== null) &&
              quick(
                everyone ? "Hide in every condition" : "Hide in this condition",
                hiddenFile(page, shownFile),
              )}
          </>
        )}
      </div>
      {settings.canEdit && unsaved && (
        <p className="text-sm text-stone-600">
          Save or discard your changes to the text first, then you can hide or reset this page.
        </p>
      )}
      {save.error && (
        <p role="alert" className="text-sm text-rose-700">
          {save.error.message}
        </p>
      )}
      {page.kind === "preview" ? (
        <>
          <PreviewPageEditor
            onUnsaved={setUnsaved}
            key={path}
            draftId={draftId}
            pageKey={path}
            previewKey={page.key}
            defaultTitle={
              (isPreviewPageKey(page.key) && defaultPreviewPage(page.key).title) || page.key
            }
            page={saved}
            emptyRevision={revision}
            fallback={inherited === null ? "" : settingsToEdit(page, inherited)}
            canEdit={settings.canEdit}
            others={others}
            onFocus={onFocus}
          />
          {info && (
            <PreviewItems
              draftId={draftId}
              pageKey={page.key}
              condition={condition}
              info={info}
              edits={edits}
            />
          )}
        </>
      ) : page.kind === "settings" ? (
        <SettingsPageEditor
          onUnsaved={setUnsaved}
          key={path}
          draftId={draftId}
          pageKey={path}
          page={saved}
          emptyRevision={revision}
          fallback={inherited === null ? "" : settingsToEdit(page, inherited)}
          canEdit={settings.canEdit}
          others={others}
          onFocus={onFocus}
        />
      ) : (
        <PageEditor
          onUnsaved={setUnsaved}
          key={path}
          draftId={draftId}
          pageKey={path}
          page={saved}
          emptyRevision={revision}
          fallback={
            inherited === null
              ? ""
              : page.unhideable
                ? inherited
                : writeSitePageFile({ ...readSitePageFile(inherited), hide: false })
          }
          titled={!page.unhideable}
          siteName={siteName}
          canEdit={settings.canEdit}
          others={others}
          onFocus={onFocus}
        />
      )}
    </div>
  );
}

/** A terms or privacy page the study wrote itself and names in `site.terms` or `site.privacy`. */
function OwnPage({ page, context }: { page: Listed & { own: string }; context: Context }) {
  const { draftId, settings, siteName, others, onFocus } = context;
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">
        Your study's own page, in {page.own}. It shows in every condition, whether or not written
        pages are on.
      </p>
      <PageEditor
        draftId={draftId}
        pageKey={page.own}
        page={settings.pages[page.own]}
        emptyRevision={settings.removedPages[page.own] ?? 0}
        titled
        own
        siteName={siteName}
        canEdit={settings.canEdit}
        others={others}
        onFocus={onFocus}
      />
    </div>
  );
}

function PageRow({
  page,
  context,
  badge,
  children,
}: {
  page: Listed;
  context: Context;
  /** One more thing to say about it, as a badge. */
  badge?: string | undefined;
  /** Shown above its editors when it's open. */
  children?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("");
  const { conditions, siteName } = context;
  const { changed, hidden } = statusOf(
    page,
    context.settings.pages,
    conditions,
    context.info?.previewItems,
  );
  // Once opened, a page's editors stay on the page, hidden when closed or on another tab, so text
  // that isn't saved yet is kept, and leaving still asks about it.
  const [opened, setOpened] = useState(false);
  const title = fillSiteName(page.title, siteName);
  const tabs = [
    { key: "", label: "All conditions" },
    ...(conditions.length > 1 ? conditions.map((key) => ({ key, label: key })) : []),
  ];

  // Someone else may have taken out the condition whose tab this was.
  const chosen = tabs.some(({ key }) => key === tab) ? tab : "";

  return (
    <li aria-label={title} className="px-4 py-2">
      <div className="flex items-start gap-3 md:items-center">
        {/* A line of its own on a wider screen, and stacked on a phone. */}
        <div className="min-w-0 flex-1 space-y-1 md:flex md:items-center md:gap-3 md:space-y-0">
          <h3 className="text-sm font-semibold md:w-48 md:shrink-0">{title}</h3>
          <p className="min-w-0 flex-1 text-xs text-stone-600">
            {page.note ??
              (page.from.length > 0
                ? `Opened from ${page.from.join(", ")}.`
                : "Nothing on this kind of site opens it, except what your study adds.")}
          </p>
          <p className="flex flex-wrap gap-1.5 md:justify-end">
            {page.own ? (
              <span className="badge">Your own page</span>
            ) : page.fallback === null ? (
              <span className="badge">{changed ? "Written" : "Not written yet"}</span>
            ) : (
              <span className={`badge ${changed ? "badge-new" : ""}`}>
                {changed ? "Changed" : "Default"}
              </span>
            )}
            {badge && <span className="badge">{badge}</span>}
            {hidden.length > 0 && (
              <span className="badge badge-wait">
                {hidden.length === conditions.length && conditions.length > 1
                  ? "Hidden in every condition"
                  : `Hidden in ${hidden.join(", ")}`}
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            setOpened(true);
          }}
          className="btn btn-sm shrink-0"
        >
          {open ? "Close" : "Edit"}
          <span className="sr-only"> {title}</span>
        </button>
      </div>
      {opened && (
        <section
          aria-label={title}
          hidden={!open}
          className="mt-2 space-y-3 border-t border-stone-200 pt-3 pb-2"
        >
          {page.about && <p className="text-sm text-stone-600">{page.about}</p>}
          {children}
          {page.own ? (
            <OwnPage page={{ ...page, own: page.own }} context={context} />
          ) : (
            <>
              {tabs.length > 1 && (
                <Tabs
                  id={id}
                  label={`${title}, by condition`}
                  tabs={tabs}
                  chosen={chosen}
                  onChoose={setTab}
                />
              )}
              {tabs.length === 1 ? (
                <PageInCondition page={page} condition={null} context={context} />
              ) : (
                tabs.map((item) => (
                  <div
                    key={item.key}
                    role="tabpanel"
                    id={panelId(id, item.key)}
                    aria-labelledby={tabId(id, item.key)}
                    hidden={item.key !== chosen}
                  >
                    <PageInCondition
                      page={page}
                      condition={item.key === "" ? null : item.key}
                      context={context}
                    />
                  </div>
                ))
              )}
            </>
          )}
        </section>
      )}
    </li>
  );
}

/**
 * Asks an agent (ADR 65) to write a preview page's items from the study's cover story, then opens
 * the draft's Agent page to watch it. The items it adds go in the draft, to read and edit before a
 * version is saved. Only shown when the server can run an agent for this draft.
 */
function DraftItemsButton({
  draftId,
  pageKey,
  title,
}: {
  draftId: string;
  pageKey: string;
  title: string;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const start = useMutation({
    mutationFn: () => {
      if (!isPreviewPageKey(pageKey)) throw new Error("That isn't a preview page.");
      return post(`/admin/drafts/${draftId}/agent`, { brief: previewDraftRequest(pageKey, title) });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["agent", draftId] });
      await navigate({ to: "/drafts/$draftId/agent", params: { draftId } });
    },
  });
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
      <button
        type="button"
        disabled={start.isPending}
        // It opens the Agent page, so it asks about unsaved changes as a link would.
        onClick={() => mayLeave() && start.mutate()}
        className="btn btn-sm"
      >
        Draft items from the cover story
      </button>
      <span className="min-w-0 flex-1">
        An agent writes a dozen items that fit your About page, consent page and site name. Read
        them before you save a version.
      </span>
      {start.error && (
        <p role="alert" className="w-full text-rose-700">
          {start.error.message}
        </p>
      )}
    </div>
  );
}

/** Whether written pages show at all, saved with the study's other settings (`sitePages`). */
function SitePagesSwitch({
  draftId,
  settings,
  launched,
}: {
  draftId: string;
  settings: DraftSettings;
  launched: boolean;
}) {
  const saved = settings.sections.study;
  const edit = useEdit(saved);
  const save = useSaver(draftId, "study", edit.reset);
  const on = edit.value.sitePages === true;
  const warning = switchWarning(launched, saved.value.sitePages === true, on);

  return (
    <section aria-label="Written pages" className="card space-y-3 p-4">
      <form className="space-y-3" onSubmit={(event) => event.preventDefault()}>
        <label className="flex items-start gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={on}
            disabled={!settings.canEdit || save.isPending}
            onChange={(event) => {
              const { sitePages: _, ...rest } = edit.value;
              edit.set(event.target.checked ? { ...rest, sitePages: true } : rest);
            }}
            className="mt-0.5"
          />
          <span>
            Open written pages from About, Help, and the rest
            <span className="block font-normal text-stone-600">
              {on
                ? "Each opens a page with the site's own look, below. Pages you haven't changed use the default wording, with your site's name in it."
                : "Off: participants see “isn't available” notices instead of these pages. Terms and privacy pages your study wrote itself still show."}
            </span>
          </span>
        </label>
        {warning && (
          <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-900">
            {warning}
          </p>
        )}
        {settings.canEdit && (
          <SaveBar
            dirty={edit.dirty}
            overtaken={edit.overtaken}
            saving={save.isPending}
            error={save.error}
            onSave={() => save.mutate({ value: edit.value, baseRevision: edit.base })}
            onDiscard={() => {
              save.reset();
              edit.reset();
            }}
          />
        )}
      </form>
    </section>
  );
}

/**
 * Where the study's survey tells participants that the settings were part of the study, if it does
 * (`debriefInSurvey`). Saved with the study section, beside `sitePages`.
 */
function DebriefInSurvey({ draftId, settings }: { draftId: string; settings: DraftSettings }) {
  const edit = useEdit(settings.sections.study);
  const save = useSaver(draftId, "study", edit.reset);
  const where = edit.value.debriefInSurvey ?? "";

  return (
    <form className="space-y-2" onSubmit={(event) => event.preventDefault()}>
      <label className="flex flex-col gap-1 text-sm font-medium">
        <span>
          Where your survey tells them instead{" "}
          <span className="font-normal text-stone-600">(optional)</span>
        </span>
        <input
          value={where}
          maxLength={200}
          placeholder="Such as: Qualtrics, last page"
          disabled={!settings.canEdit || save.isPending}
          onChange={(event) => {
            const { debriefInSurvey: _, ...rest } = edit.value;
            const next = event.target.value;
            edit.set(next.trim() === "" ? rest : { ...rest, debriefInSurvey: next });
          }}
          className="rounded border border-stone-300 px-2 py-1.5 text-sm disabled:bg-stone-100"
        />
        <span className="text-xs font-normal text-stone-600">
          Only if your study's survey tells participants that the settings they could change were
          part of the study. With this filled in, the paragraph below isn't shown in any condition.
        </span>
      </label>
      {settings.canEdit && (edit.dirty || edit.overtaken) && (
        <SaveBar
          dirty={edit.dirty}
          overtaken={edit.overtaken}
          saving={save.isPending}
          error={save.error}
          onSave={() => save.mutate({ value: edit.value, baseRevision: edit.base })}
          onDiscard={() => {
            save.reset();
            edit.reset();
          }}
        />
      )}
    </form>
  );
}

/** Where the debrief shows, as the study is now, in words. */
function debriefNote(study: StudySettings): string {
  if (study.debriefInSurvey !== undefined) {
    return `Not shown: your survey tells participants instead (${study.debriefInSurvey}).`;
  }
  const place = debriefPlace(study);
  if (place?.where === "page") {
    return "Shown at the end of the last page after the feed.";
  }
  return place?.where === "exit" ? "Shown in the exit message." : "Nowhere to show it yet.";
}

const ABOUT_DEBRIEF =
  "It shows at the end of the last page after the feed, or else in the exit message, which an exit that sends people away doesn't show. {site} stands for the site's name, and {settings} for the settings pages they could change.";

/** Where each page is opened from on this kind of site, in words. */
function openedFrom(layout: LayoutKey, key: string, hidden: string[]) {
  const from = DECOR_ITEMS[layout]
    .filter((item) => item.page === key)
    .map(
      (item) =>
        `${item.label} (${item.where}${hidden.includes(item.key) ? ", which your study hides" : ""})`,
    );
  // Every settings page has a line for the cover story.
  if (key === "about") {
    return [...from, "the About line (Settings page)"];
  }
  // Nothing in a layout's menu opens these: an ad's label does, and Ad preferences is a setting.
  if (key === "ad-why") {
    return [...from, "The label on every ad"];
  }
  if (key === "ad-preferences") {
    return [...from, "Settings, and the label's sheet"];
  }
  return from;
}

export function SitePagesPage() {
  const { draftId } = useParams({ from: "/drafts/$draftId/site-pages" });
  const settings = useQuery({
    queryKey: ["draft", draftId, "settings"],
    queryFn: () => get<DraftSettings>(`/admin/drafts/${draftId}/settings`),
  });
  const info = useQuery({
    queryKey: ["draft", draftId, "info"],
    queryFn: () => get<DraftInfo>(`/admin/drafts/${draftId}`),
  });
  // The same request as the list of studies, to know whether anyone has joined this one.
  const studies = useQuery({
    queryKey: ["studies", false],
    queryFn: () => get<{ studies: StudySummary[]; archivedCount: number }>("/admin/studies"),
  });
  // Whether the server can run an agent for this draft, for the draft button on preview pages.
  const agent = useQuery({
    queryKey: ["agent", draftId],
    queryFn: () => get<{ canRun: boolean }>(`/admin/drafts/${draftId}/agent`),
  });
  const edits = useDraftEdits(draftId);
  const [section, setSection] = useState<string | null>(null);
  const others = useDraftPresence(draftId, null, section);
  const report = useUnsavedReports();

  if (!settings.data) {
    return null;
  }
  const data = settings.data;
  const study = data.sections.study.value;
  const layout =
    study.platform.layout ?? TEMPLATES[study.platform.template ?? DEFAULT_TEMPLATE].layout;
  const siteName = study.site.name;
  const decorHidden = study.platform.decor?.hide ?? [];
  const conditions = data.sections.conditions.value.conditions.arms.map(({ key }) => key);
  const decorOff = info.data?.conditions.every(({ features }) => !features.decor) === true;
  const studyRow = studies.data?.studies.find(({ openDraftId }) => openDraftId === draftId);
  const launched =
    studyRow !== undefined && (studyRow.liveVersionId !== null || studyRow.participants > 0);

  const written: Listed[] = writtenPagesFor(layout).map((key: WrittenPageKey) => {
    const own =
      key === "terms" ? study.site.terms : key === "privacy" ? study.site.privacy : undefined;
    const fallback = defaultWrittenPage(layout, key);
    const base = data.pages[sitePageFile(key)]?.text;
    return {
      key,
      title: (base && readSitePageFile(base).title) || fallback.title,
      from: openedFrom(layout, key, decorHidden),
      fallback: own ? null : writeSitePageFile({ ...fallback, hide: false }),
      ...(own ? { own } : {}),
    };
  });
  const added: Listed[] = (study.platform.decor?.add ?? []).flatMap(({ label, page }) =>
    page && !written.some(({ key }) => key === page)
      ? [
          {
            key: page,
            title:
              (data.pages[sitePageFile(page)] &&
                readSitePageFile(data.pages[sitePageFile(page)]?.text ?? "").title) ||
              label,
            from: [`${label} (added by your study)`],
            fallback: null,
          },
        ]
      : [],
  );
  const settingsTitle = fillSiteName(SETTINGS_LAYOUT[layout].title, siteName);
  const settingsPages: Listed[] = SETTINGS_LAYOUT[layout].sections.flatMap(({ heading, pages }) =>
    pages.map((key) => {
      const fallback = writeSettingsPageFile(defaultSettingsPage(layout, key));
      const base = data.pages[settingsPageFile(key)]?.text;
      const read = base === undefined ? null : readSettingsPageFile(base);
      const where = heading
        ? `${settingsTitle} › ${fillSiteName(heading, siteName)}`
        : settingsTitle;
      return {
        key,
        kind: "settings" as const,
        title:
          (read && "page" in read && read.page.title) ||
          defaultSettingsPage(layout, key).title ||
          key,
        from: [`the settings page (${where})`],
        fallback,
      };
    }),
  );
  const previews: Listed[] = previewPagesFor(layout).map((key) => {
    const base = data.pages[previewPageFile(key)]?.text;
    const read = base === undefined ? null : readPreviewPageFile(base);
    return {
      key,
      kind: "preview" as const,
      title: (read && "page" in read && read.page.title) || defaultPreviewPage(key).title || key,
      from: openedFrom(layout, key, decorHidden),
      fallback: previewFallback(key),
    };
  });
  // Everything the study's settings say, as needsDebrief and the debrief's note read them.
  const studySettings = {
    ...data.sections.study.value,
    ...data.sections.conditions.value,
    ...data.sections.feed.value,
    ...data.sections.flow.value,
  } as StudySettings;
  const pageTexts = Object.fromEntries(
    Object.entries(data.pages).map(([key, { text }]) => [key, text]),
  );
  const debriefMissing = needsDebrief(studySettings, pageTexts);
  const debrief: Listed = {
    key: "debrief",
    title: "Debrief",
    from: [],
    note: debriefNote(studySettings),
    about: ABOUT_DEBRIEF,
    fallback: DEFAULT_DEBRIEF,
    unhideable: true,
  };
  const context: Context = {
    draftId,
    settings: data,
    conditions,
    siteName,
    others,
    onFocus: setSection,
    info: info.data,
    edits,
  };

  return (
    <ReportUnsaved.Provider value={report}>
      <div className="page space-y-4">
        <PageHead
          crumbs={<DraftCrumbs draftId={draftId} />}
          title="Site pages"
          intro="What About, Help, Careers, and the rest open on the site, in place of a notice that they aren't available. Each page saves with its own button. Participants get them once you save the draft as a version and launch it."
        />
        <SitePagesSwitch draftId={draftId} settings={data} launched={launched} />
        {decorOff && (
          <p className="rounded bg-amber-50 p-2 text-sm text-amber-900">
            Menus and small print for show are off in every condition, so nothing opens these pages.
            Turn them on in{" "}
            <Link to="/drafts/$draftId/settings" params={{ draftId }} className="underline">
              Settings
            </Link>
            .
          </p>
        )}
        {debriefMissing && (
          <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-900">
            Participants can change settings on this site, and nothing tells them afterwards that
            those settings were part of the study: the debrief goes on a page after the feed, or in
            the exit message, and the exit sends people away. Add a page step after the feed in{" "}
            <Link
              to="/drafts/$draftId/settings"
              params={{ draftId }}
              hash="settings-flow"
              className="underline"
            >
              Study flow
            </Link>
            , or say where your survey tells them, under Debrief below. A version can't be saved
            until then.
          </p>
        )}
        <h2 className="pt-2 font-semibold">Pages</h2>
        <ul aria-label="This kind of site's pages" className={LIST}>
          {written.map((page) => (
            <PageRow key={page.key} page={page} context={context} />
          ))}
        </ul>
        <h2 className="pt-2 font-semibold">Settings</h2>
        <p className="text-sm text-stone-600">
          The pages {settingsTitle} opens, with switches and choices. A participant's choices are
          remembered and recorded, and change nothing else on the site.
        </p>
        <ul aria-label="Settings pages" className={LIST}>
          {settingsPages.map((page) => (
            <PageRow key={page.key} page={page} context={context} />
          ))}
          <PageRow
            page={debrief}
            context={context}
            badge={study.debriefInSurvey === undefined ? undefined : "In your survey"}
          >
            <DebriefInSurvey draftId={draftId} settings={data} />
          </PageRow>
        </ul>
        {previews.length > 0 && (
          <>
            <h2 className="pt-2 font-semibold">Previews</h2>
            <p className="text-sm text-stone-600">
              Features this kind of site only shows, such as a marketplace, each with a banner and
              sample items. Nothing on them works: a participant's opening an item and pressing its
              buttons are recorded.
            </p>
            <ul aria-label="Preview pages" className={LIST}>
              {previews.map((page) => (
                <PageRow key={page.key} page={page} context={context}>
                  {data.canEdit && agent.data?.canRun && (
                    <DraftItemsButton
                      draftId={draftId}
                      pageKey={page.key}
                      title={fillSiteName(page.title, siteName)}
                    />
                  )}
                </PageRow>
              ))}
            </ul>
          </>
        )}
        {added.length > 0 && (
          <>
            <h2 className="pt-2 font-semibold">Pages your study added</h2>
            <ul aria-label="Pages your study added" className={LIST}>
              {added.map((page) => (
                <PageRow key={page.key} page={page} context={context} />
              ))}
            </ul>
          </>
        )}
      </div>
    </ReportUnsaved.Provider>
  );
}
