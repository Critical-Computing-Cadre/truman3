import { Fragment } from "react";
import {
  AddedDecor,
  AddedMark,
  Decor,
  SearchBox,
  SearchButton,
  SmallPrint,
  useDecor,
} from "../chrome.tsx";
import { LinkIcon } from "../icons.tsx";
import type { PageHeaderProps } from "./page-props.ts";

function Stroke({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5 shrink-0"
      style={{ strokeWidth: "var(--icon-stroke, 1.8)" }}
    >
      <path d={d} />
    </svg>
  );
}

const MENU: [string, string, string][] = [
  ["browse", "Browse", "M4 5h7v7H4zM13 5h7v7h-7zM4 14h7v5H4zM13 14h7v5h-7z"],
  [
    "esports",
    "Esports",
    "M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8",
  ],
  [
    "music",
    "Music",
    "M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z",
  ],
];

/**
 * A streaming site (ADR 112): a bar across the top with the name and a search box, and a menu of
 * sections down the left on a wide screen. On a phone the sections run along the bottom. There's
 * nowhere to post from: people here watch, and later chat.
 */
export function LiveHeader({ renderBrand, home, links, action }: PageHeaderProps) {
  const decor = useDecor();
  const tabs = [home, ...links];
  const row =
    "flex w-full items-center gap-5 rounded-lg px-3 py-2 text-sm hover:bg-stone-100 aria-[current=page]:bg-stone-100 aria-[current=page]:font-semibold";
  return (
    <>
      <header data-bar="top" className="sticky top-0 z-20 bg-white">
        <nav className="flex h-14 items-center gap-4 px-4">
          {renderBrand(
            "flex min-w-0 shrink-0 items-center gap-1.5 text-lg font-bold tracking-tight md:w-52",
          )}
          <SearchBox
            placeholder="Search"
            className="mx-auto hidden w-full max-w-xl sm:block"
            inputClassName="rounded-full border border-stone-300 py-2 focus:border-accent"
          />
          {action && <span className="ml-auto shrink-0 sm:ml-0">{action}</span>}
          {/* On a phone there's no room for the box, so a button opens the search page. */}
          <SearchButton
            className={`${action ? "" : "ml-auto "}flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-stone-100 sm:hidden`}
          />
        </nav>
      </header>
      <nav
        aria-label="Sections"
        className="fixed top-14 bottom-0 left-0 z-10 hidden w-56 flex-col gap-0.5 overflow-y-auto bg-white px-3 pb-4 md:flex"
      >
        {tabs.map(({ key, label, render }) => (
          <span key={key} className="relative flex items-center" title={label}>
            <span className="pointer-events-none absolute left-3">
              <LinkIcon name={key} className="h-5 w-5" />
            </span>
            {render(`${row} pl-12`)}
          </span>
        ))}
        {decor && (
          <>
            <hr className="my-3 border-stone-200" />
            {MENU.map(([key, label, d]) => (
              <Decor key={key} id={key} className={row}>
                <Stroke d={d} />
                {label}
              </Decor>
            ))}
          </>
        )}
        <AddedDecor
          className={row}
          render={(label) => <AddedMark label={label} className="h-5 w-5" />}
        />
        <SmallPrint className="mt-auto px-3 pt-6" />
      </nav>
      <nav
        aria-label="Sections on a phone"
        data-bar="bottom"
        className="fixed inset-x-0 bottom-0 z-20 flex border-t border-stone-200 bg-white md:hidden"
      >
        {tabs.map(({ key, render }) => (
          <Fragment key={key}>
            <span className="relative flex min-w-0 flex-1 flex-col items-center pt-2 text-stone-700 has-[[aria-current=page]]:text-stone-950">
              <LinkIcon name={key} className="pointer-events-none h-5 w-5" />
              {render(
                "w-full truncate px-1 pt-0.5 pb-1.5 text-center text-[0.65rem] after:absolute after:inset-0",
              )}
            </span>
          </Fragment>
        ))}
      </nav>
    </>
  );
}
