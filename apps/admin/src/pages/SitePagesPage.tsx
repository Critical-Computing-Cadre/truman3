import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  DECOR_ITEMS,
  DEFAULT_TEMPLATE,
  defaultWrittenPage,
  fillSiteName,
  type LayoutKey,
  readSitePageFile,
  sitePageFile,
  TEMPLATES,
  type WrittenPageKey,
  writeSitePageFile,
  writtenPagesFor,
} from "@truman3/core";
import { useState } from "react";
import { type DraftInfo, type DraftSettings, get, type StudySummary } from "../api.ts";
import { PageEditor } from "../components/PageEditor.tsx";
import { DraftCrumbs, PageHead } from "../components/PageHead.tsx";
import {
  ReportUnsaved,
  SaveBar,
  useEdit,
  useSaver,
  useUnsavedReports,
} from "../components/SaveBar.tsx";
import { useDraftPresence } from "./DraftPage.tsx";

type Others = ReturnType<typeof useDraftPresence>;

/** Words a study's people won't notice, so "Default" means nobody changed what the catalog says. */
const same = (a: string, b: string) => a.trim() === b.trim();

/** One page in the list, and what's needed to show and edit it. */
interface Listed {
  key: string;
  title: string;
  /** Where on this kind of site it's opened from. */
  from: string[];
  /** The file it has until a study writes its own, or null for a page only the study has. */
  fallback: string | null;
  /** A terms or privacy page the study names in `site.terms` or `site.privacy`. */
  own?: string;
}

interface Context {
  draftId: string;
  settings: DraftSettings;
  conditions: string[];
  siteName: string;
  others: Others;
  onFocus: (section: string) => void;
}

/** The file a condition reads: its own, else the one for everyone, else the fallback. */
function fileIn(page: Listed, pages: DraftSettings["pages"], condition: string | null) {
  const own = condition === null ? undefined : pages[sitePageFile(page.key, condition)]?.text;
  return own ?? pages[sitePageFile(page.key)]?.text ?? page.fallback;
}

/** Default, or Changed, and the conditions it's hidden in. */
function statusOf(page: Listed, { settings, conditions }: Context) {
  const { pages } = settings;
  const base = pages[sitePageFile(page.key)]?.text;
  const asShown = (file: string) => writeSitePageFile({ ...readSitePageFile(file), hide: false });
  const changed =
    (base !== undefined &&
      (page.fallback === null || !same(asShown(base), asShown(page.fallback)))) ||
    conditions.some((condition) => {
      const file = pages[sitePageFile(page.key, condition)]?.text;
      return file !== undefined && !readSitePageFile(file).hide;
    });
  const hidden = conditions.filter((condition) => {
    const file = fileIn(page, pages, condition);
    return file !== null && readSitePageFile(file).hide;
  });
  return { changed, hidden };
}

function Tabs({
  tabs,
  chosen,
  onChoose,
  label,
}: {
  tabs: { key: string; label: string }[];
  chosen: string;
  onChoose: (key: string) => void;
  label: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-wrap gap-1 border-b border-stone-200"
    >
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={tab.key === chosen}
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
  const { draftId, settings, siteName, others, onFocus } = context;
  const path = sitePageFile(page.key, condition ?? undefined);
  const saved = settings.pages[path];
  const revision = saved?.revision ?? settings.removedPages[path] ?? 0;
  // What shows here without a file of its own.
  const inherited = condition === null ? page.fallback : fileIn(page, settings.pages, null);
  const shown = readSitePageFile(saved?.text ?? inherited ?? "");
  const save = useSaver(draftId, `page:${path}`, () => {});
  const everyone = condition === null;

  const quick = (label: string, value: string | null) => (
    <button
      type="button"
      disabled={save.isPending}
      onClick={() => save.mutate({ value, baseRevision: revision })}
      className="btn btn-sm"
    >
      {label}
    </button>
  );

  if (saved && shown.hide) {
    return (
      <div className="space-y-2">
        <p className="text-sm">
          {everyone ? "Hidden in every condition." : "Hidden in this condition."} Nothing on the
          site opens it{everyone ? "" : " here"}.
        </p>
        {settings.canEdit && quick("Show it again", writeSitePageFile({ ...shown, hide: false }))}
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
    (saved === undefined ||
      same(saved.text, writeSitePageFile({ ...readSitePageFile(page.fallback), hide: false })));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm text-stone-600">
        <span className="mr-auto">
          {shown.hide
            ? "Hidden in every condition, from All conditions. Saving a page here shows it in this condition."
            : everyone
              ? page.fallback === null
                ? saved
                  ? "Written by your study."
                  : "Not written yet. Until it is, what opens it says it isn't available."
                : isDefault
                  ? "The default. It's copied into the study when you save a version."
                  : "Your own wording."
              : saved
                ? "Different in this condition."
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
            {!shown.hide &&
              (saved || inherited !== null) &&
              quick(
                everyone ? "Hide in every condition" : "Hide in this condition",
                writeSitePageFile({ ...shown, hide: true }),
              )}
          </>
        )}
      </div>
      {save.error && (
        <p role="alert" className="text-sm text-rose-700">
          {save.error.message}
        </p>
      )}
      <PageEditor
        key={path}
        draftId={draftId}
        pageKey={path}
        page={saved}
        emptyRevision={revision}
        fallback={
          inherited === null
            ? ""
            : writeSitePageFile({ ...readSitePageFile(inherited), hide: false })
        }
        titled
        siteName={siteName}
        canEdit={settings.canEdit}
        others={others}
        onFocus={onFocus}
      />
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
        siteName={siteName}
        canEdit={settings.canEdit}
        others={others}
        onFocus={onFocus}
      />
    </div>
  );
}

function PageRow({ page, context }: { page: Listed; context: Context }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("");
  const { conditions, siteName } = context;
  const { changed, hidden } = statusOf(page, context);
  const title = fillSiteName(page.title, siteName);
  const tabs = [
    { key: "", label: "All conditions" },
    ...(conditions.length > 1 ? conditions.map((key) => ({ key, label: key })) : []),
  ];

  return (
    <li aria-label={title} className="card space-y-3 p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0 space-y-1">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-stone-600">
            {page.from.length > 0
              ? `Opened from ${page.from.join(", ")}.`
              : "Nothing on this kind of site opens it, except what your study adds."}
          </p>
          <p className="flex flex-wrap gap-1.5">
            {page.own ? (
              <span className="badge">Your own page</span>
            ) : page.fallback === null ? (
              <span className="badge">{changed ? "Written" : "Not written yet"}</span>
            ) : (
              <span className={`badge ${changed ? "badge-new" : ""}`}>
                {changed ? "Changed" : "Default"}
              </span>
            )}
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
          onClick={() => setOpen(!open)}
          className="btn btn-sm"
        >
          {open ? "Close" : "Edit"}
          <span className="sr-only"> {title}</span>
        </button>
      </div>
      {open && (
        <section aria-label={title} className="space-y-3 border-t border-stone-200 pt-3">
          {page.own ? (
            <OwnPage page={{ ...page, own: page.own }} context={context} />
          ) : (
            <>
              {tabs.length > 1 && (
                <Tabs label={`${title}, by condition`} tabs={tabs} chosen={tab} onChoose={setTab} />
              )}
              <div role={tabs.length > 1 ? "tabpanel" : undefined}>
                <PageInCondition
                  key={tab}
                  page={page}
                  condition={tab === "" ? null : tab}
                  context={context}
                />
              </div>
            </>
          )}
        </section>
      )}
    </li>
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
        {launched && on && saved.value.sitePages !== true && (
          <p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-900">
            People who join after this is saved will see these pages. People already in the study
            won't, so they'd be on a different site. If that matters, start a new study instead.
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

/** Where each page is opened from on this kind of site, in words. */
function openedFrom(layout: LayoutKey, key: string, hidden: string[]) {
  const from = DECOR_ITEMS[layout]
    .filter((item) => item.page === key)
    .map(
      (item) =>
        `${item.label} (${item.where}${hidden.includes(item.key) ? ", which your study hides" : ""})`,
    );
  // Every settings page has a line for the cover story.
  return key === "about" ? [...from, "the About line (Settings page)"] : from;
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
  const context: Context = {
    draftId,
    settings: data,
    conditions,
    siteName,
    others,
    onFocus: setSection,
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
        <ul aria-label="This kind of site's pages" className="space-y-3">
          {written.map((page) => (
            <PageRow key={page.key} page={page} context={context} />
          ))}
        </ul>
        {added.length > 0 && (
          <>
            <h2 className="pt-2 font-semibold">Pages your study added</h2>
            <ul aria-label="Pages your study added" className="space-y-3">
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
