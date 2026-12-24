import { useQuery } from "@tanstack/react-query";
import { Link, useMatches } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type DraftInfo, get, type Researcher } from "../api.ts";
import { guideFor } from "../guide-links.ts";
import { Logo } from "./Logo.tsx";
import { forgetUnsavedChanges, mayLeave } from "./PageHead.tsx";

/**
 * The frame every signed-in page sits in: a bar across the top that says where you are and who you
 * are, and a menu down the left. The menu is the lab's pages, until you open a study to edit, when
 * it becomes that study's pages. On a phone the menu is a row that scrolls sideways.
 */

const ICONS = {
  community:
    "M4 6.500h11a1.500 1.500 0 0 1 1.500 1.500v6a1.500 1.500 0 0 1-1.500 1.500H9l-3.500 3v-3H4A1.500 1.500 0 0 1 2.500 14V8A1.500 1.500 0 0 1 4 6.500zM19 9.500h1a1.500 1.500 0 0 1 1.500 1.500v6A1.500 1.500 0 0 1 20 18.500h-1v2.500l-3-2.500",
  studies: "M4 5h16v4H4zM4 11h16v4H4zM4 17h10v2H4z",
  lab: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.800 3h10.400a2 2 0 0 0 1.800-3l-5-9V3M7.500 15h9",
  agents:
    "M12 3v3M7 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM9.500 11v2M14.500 11v2M2 12h3M19 12h3",
  labs: "M3 21V8l6-4v17M9 21V10h8l4 3v8M2 21h20M13 14h2M13 17h2",
  back: "M15 5l-7 7 7 7",
  library: "M4 5v14M8 5v14M12 5v14M15.500 6l4 13",
  help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 .900-1 1.700M12 17h.010",
  feed: "M4 4h16v6H4zM4 14h16v6H4z",
  cast: "M9 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.500a3.500 3.500 0 0 1 0 6.500M18 14.500a6.500 6.500 0 0 1 3.500 5.500",
  stories: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  spaces: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  moderation: "M12 3l8 3v6c0 4.500-3.200 8-8 9-4.800-1-8-4.500-8-9V6zM9 12l2 2 4-4",
  beats: "M3 12h4l2-6 4 12 2-6h6",
  tests: "M5 12l4 4L19 6M5 20h14",
  personas: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0",
  agent:
    "M12 3l1.800 4.700L18.500 9.500l-4.700 1.800L12 16l-1.800-4.700L5.500 9.500l4.700-1.800zM18 15l.900 2.100L21 18l-2.100.900L18 21l-.900-2.100L15 18l2.100-.900z",
  pages: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  settings:
    "M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM6 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0z",
} as const;

function Icon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[1.125rem] w-[1.125rem] shrink-0"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

const ITEM = "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap";
const item = (here: boolean) =>
  here
    ? `${ITEM} bg-primary-soft font-semibold text-primary`
    : `${ITEM} text-stone-700 hover:bg-stone-100`;

function Group({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <li className="contents md:block">
      {label && (
        <p className="hidden px-2.5 pt-4 pb-1 text-xs font-semibold tracking-wide text-stone-600 uppercase md:block">
          {label}
        </p>
      )}
      <ul className="contents md:block md:space-y-0.5">{children}</ul>
    </li>
  );
}

/** Whether any condition of a study uses a feature that the Moderation page sets up. */
export function usesModeration(conditions: DraftInfo["conditions"]) {
  return conditions.some(
    ({ features }) =>
      features.removal ||
      features.warnings ||
      features.flagAnswers ||
      features.reportAnswers ||
      features.bans ||
      features.autoRules ||
      features.appeals ||
      features.labels ||
      features.contextNotes,
  );
}

/** The pages of one study being edited. The same request the builder makes, so it's shared. */
function StudyMenu({ draftId, here }: { draftId: string; here: string }) {
  const info = useQuery({
    queryKey: ["draft", draftId, "info"],
    queryFn: () => get<DraftInfo>(`/admin/drafts/${draftId}`),
  });
  const conditions = info.data?.conditions ?? [];
  const page = (
    path:
      | ""
      | "/cast"
      | "/community"
      | "/stories"
      | "/spaces"
      | "/moderation"
      | "/beats"
      | "/scenarios"
      | "/personas"
      | "/agent"
      | "/site-pages"
      | "/settings",
    label: string,
    icon: keyof typeof ICONS,
  ) => (
    <li>
      <Link
        to={`/drafts/$draftId${path}`}
        params={{ draftId }}
        activeOptions={{ exact: true }}
        aria-current={here === `/drafts/$draftId${path}` ? "page" : undefined}
        className={item(here === `/drafts/$draftId${path}`)}
      >
        <Icon name={icon} />
        {label}
      </Link>
    </li>
  );
  return (
    <>
      <Group>
        <li>
          <Link
            to="/"
            activeOptions={{ exact: true }}
            className={`${ITEM} text-stone-600 hover:bg-stone-100`}
          >
            <Icon name="back" />
            Studies
          </Link>
        </li>
      </Group>
      <Group label="What's in it">
        {page("", "Feed", "feed")}
        {page("/cast", "Cast", "cast")}
        {page("/community", "Written posts", "community")}
        {conditions.some(({ features }) => features.stories) &&
          page("/stories", "Stories", "stories")}
        {conditions.some(({ features }) => features.spaces) && page("/spaces", "Spaces", "spaces")}
        {page("/site-pages", "Site pages", "pages")}
      </Group>
      <Group label="What happens">
        {page("/beats", "Beats", "beats")}
        {usesModeration(conditions) && page("/moderation", "Moderation", "moderation")}
      </Group>
      <Group label="Checking it">
        {page("/scenarios", "Scenario tests", "tests")}
        {page("/personas", "Personas", "personas")}
      </Group>
      <Group label="Setting it up">
        {page("/settings", "Settings", "settings")}
        {page("/agent", "Agent", "agent")}
      </Group>
    </>
  );
}

function LabMenu({ me, here }: { me: Researcher; here: string }) {
  const elsewhere = ["/lab", "/operator", "/tokens", "/library"];
  return (
    <Group>
      <li>
        <Link
          to="/"
          activeOptions={{ exact: true }}
          aria-current={elsewhere.includes(here) ? undefined : "page"}
          className={item(!elsewhere.includes(here))}
        >
          <Icon name="studies" />
          Studies
        </Link>
      </li>
      <li>
        <Link
          to="/library"
          aria-current={here === "/library" ? "page" : undefined}
          className={item(here === "/library")}
        >
          <Icon name="library" />
          Library
        </Link>
      </li>
      <li>
        <Link
          to="/lab"
          aria-current={here === "/lab" ? "page" : undefined}
          className={item(here === "/lab")}
        >
          <Icon name="lab" />
          Your lab
        </Link>
      </li>
      <li>
        <Link
          to="/tokens"
          aria-current={here === "/tokens" ? "page" : undefined}
          className={item(here === "/tokens")}
        >
          <Icon name="agents" />
          Access for agents
        </Link>
      </li>
      {me.operator && (
        <li>
          <Link
            to="/operator"
            aria-current={here === "/operator" ? "page" : undefined}
            className={item(here === "/operator")}
          >
            <Icon name="labs" />
            Labs
          </Link>
        </li>
      )}
    </Group>
  );
}

/**
 * The menu: down the left on a wider screen, and on a phone a row that scrolls sideways. There, the
 * page you're on is scrolled into view, and the edge fades while there's more to scroll to, so the
 * pages past the edge aren't missed.
 */
function Menu({ label, here, children }: { label: string; here: string; children: ReactNode }) {
  const row = useRef<HTMLElement>(null);
  const [more, setMore] = useState({ before: false, after: false });

  // biome-ignore lint/correctness/useExhaustiveDependencies: run again on each page, to scroll to it.
  useEffect(() => {
    const element = row.current;
    if (!element) {
      return;
    }
    const measure = () =>
      setMore({
        before: element.scrollLeft > 4,
        after: element.scrollLeft + element.clientWidth < element.scrollWidth - 4,
      });
    const current = element.querySelector<HTMLElement>("[aria-current='page']");
    if (current && element.scrollWidth > element.clientWidth) {
      element.scrollLeft = current.offsetLeft - element.clientWidth / 2 + current.clientWidth / 2;
    }
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      element.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [here]);

  const fade =
    more.before && more.after
      ? "[mask-image:linear-gradient(to_right,transparent,black_2rem,black_calc(100%-2rem),transparent)]"
      : more.after
        ? "[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]"
        : more.before
          ? "[mask-image:linear-gradient(to_right,transparent,black_2rem)]"
          : "";

  return (
    <nav
      ref={row}
      aria-label={label}
      className={`shrink-0 overflow-x-auto border-b border-stone-200 bg-white md:w-56 md:overflow-x-visible md:border-r md:border-b-0 md:[mask-image:none] ${fade}`}
    >
      <ul className="flex gap-1 p-2 md:sticky md:top-0 md:block md:max-h-dvh md:space-y-0.5 md:overflow-y-auto md:p-3">
        {children}
      </ul>
    </nav>
  );
}

export function Frame({
  me,
  onSignOut,
  notice,
  children,
}: {
  me: Researcher;
  onSignOut: () => void;
  notice: ReactNode;
  children: ReactNode;
}) {
  const matches = useMatches();
  const last = matches.at(-1);
  const here = (last?.routeId ?? "/") as string;
  const draftId = (last?.params as { draftId?: string } | undefined)?.draftId;
  const guide = guideFor(here);
  const labs = me.teams.map(({ name }) => name).join(", ");
  const initial = me.name.trim().charAt(0).toUpperCase() || "?";

  return (
    // Following a link in the app with unsaved changes on the page asks first.
    <div
      className="min-h-dvh"
      onClickCapture={(event) => {
        const link = (event.target as HTMLElement).closest("a[href]");
        if (
          link &&
          !link.getAttribute("href")?.startsWith("#") &&
          link.getAttribute("target") !== "_blank" &&
          !mayLeave()
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <a
        href="#content"
        className="sr-only rounded-md bg-white px-3 py-2 text-sm font-medium focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
      >
        Skip to the page
      </a>
      <header className="flex h-12 items-center gap-3 border-b border-stone-200 bg-white px-4 text-sm">
        <Link to="/" className="flex items-center gap-2 font-semibold">
          <Logo />
          Truman 3
        </Link>
        {labs && (
          <span className="hidden truncate border-l border-stone-200 pl-3 text-stone-600 sm:inline">
            {labs}
          </span>
        )}
        <a
          href={guide.href}
          target="_blank"
          rel="noreferrer noopener"
          title={`Opens the guide at "${guide.about}"`}
          className="ml-auto flex items-center gap-1.5 rounded-md px-2 py-1 text-stone-600 hover:bg-stone-100"
        >
          <Icon name="help" />
          Guide
        </a>
        <span className="hidden items-center gap-2 border-l border-stone-200 pl-3 sm:flex">
          <span
            aria-hidden="true"
            className="flex h-6 w-6 items-center justify-center rounded-full bg-stone-200 text-xs font-semibold text-stone-700"
          >
            {initial}
          </span>
          {me.name}
        </span>
        <button
          type="button"
          className="rounded-md px-2 py-1 text-stone-600 hover:bg-stone-100"
          onClick={() => {
            // Before signing out, since nothing can be saved after it.
            if (mayLeave()) {
              forgetUnsavedChanges();
              onSignOut();
            }
          }}
        >
          Sign out
        </button>
      </header>
      {notice}
      <div className="md:flex md:min-h-[calc(100dvh-3rem)]">
        <Menu label={draftId ? "This study" : "Your lab"} here={here}>
          {draftId ? <StudyMenu draftId={draftId} here={here} /> : <LabMenu me={me} here={here} />}
        </Menu>
        <main id="content" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}
