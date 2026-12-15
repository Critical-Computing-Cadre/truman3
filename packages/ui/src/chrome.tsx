import {
  addedDecorKey,
  DECOR_ITEMS,
  type DecorItem,
  type DecorTarget,
  isPreviewPageKey,
} from "@truman3/core";
import {
  cloneElement,
  createContext,
  type FormEvent,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
  useContext,
  useEffect,
  useState,
} from "react";
import { Avatar } from "./Avatar.tsx";
import { SearchIcon } from "./icons.tsx";
import { useFeature, usePlatform } from "./platform.tsx";

/**
 * What a layout needs to draw the page around posts the way a real site would: who's looking, what
 * the site is called, and where its real pages are. The participant app fills this in. Without it,
 * as in the builder's preview, a layout draws only the posts.
 */
export interface Chrome {
  siteName: string;
  viewer: {
    name: string;
    username: string;
    pictureUrl: string | null;
    /** A link to their own page. */
    render: (className: string, children: ReactNode) => ReactNode;
  } | null;
  /** Looks something up, where the platform has somewhere to look. Without it, the box is for show. */
  onSearch?: ((words: string) => void) | undefined;
  /**
   * A link to the search page, where the study has search. A layout with no room for the box on a
   * phone shows it as an icon in its top bar instead.
   */
  searchPage?: ((className: string, children: ReactNode) => ReactNode) | undefined;
  /** Direct messages, on a platform that has them. */
  messages?:
    | { unread: number; render: (className: string, children: ReactNode) => ReactNode }
    | undefined;
  /**
   * The real pages this study has that something for show can open instead of saying it isn't
   * available. One that's missing here stays for show.
   */
  go: Partial<Record<DecorTarget, (className: string, children: ReactNode) => ReactNode>>;
  /**
   * The site pages they can open, such as About, Notifications and Marketplace, where the study has
   * site pages on. A control that names a page opens it when `keys` has it, and isn't drawn when
   * the page is hidden, so nothing leads to a page that's hidden. A written or settings page not in
   * `keys` is hidden; a preview page is hidden only when `hidden` has it, and one in neither is a
   * page the version has no file for (saved before preview pages), whose control stays as it was.
   * Without this, controls work as they did before site pages: for show, or a real page from `go`.
   * `from` is the control's key, recorded.
   */
  sitePage?:
    | {
        keys: ReadonlySet<string>;
        /** The preview pages the version has that their condition hides. */
        hidden: ReadonlySet<string>;
        render: (key: string, from: string, className: string, children: ReactNode) => ReactNode;
      }
    | undefined;
  /** Someone pressed something that's only for show, to be recorded. */
  onDecor?: ((key: string, label: string) => void) | undefined;
  /** Opens the window for writing a post, where they can post. */
  compose?: (() => void) | undefined;
}

const ChromeContext = createContext<Chrome | null>(null);
/** Says that something pressed isn't there, where the page has somewhere to say it. */
const NoticeContext = createContext<(name: string) => void>(() => {});

/** How long the note stays, which is long enough to read and short enough not to be in the way. */
const NOTICE_MS = 3500;

/**
 * Gives layouts what they need to draw the page, and says so when someone presses something that's
 * only for show, the way a real site says a part of it is down.
 */
export function ChromeProvider({ value, children }: { value: Chrome; children: ReactNode }) {
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (notice === null) {
      return;
    }
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <ChromeContext.Provider value={value}>
      <NoticeContext.Provider value={setNotice}>
        {children}
        <p
          role="status"
          className={`fixed bottom-20 left-1/2 z-40 max-w-[90vw] -translate-x-1/2 rounded-lg bg-stone-900 px-4 py-2.5 text-sm text-white shadow-lg transition-opacity ${notice === null ? "pointer-events-none opacity-0" : "opacity-100"}`}
        >
          {notice !== null && `${notice} isn't available right now. Please try again later.`}
        </p>
      </NoticeContext.Provider>
    </ChromeContext.Provider>
  );
}

/**
 * Starts a post from one of the page's own bars, for a kind of site that has a button there on a
 * phone. It's named "Compose" on all of them, whatever it looks like. Nothing where they can't post.
 */
export function ComposeButton({
  className,
  children,
  onPost,
}: {
  className: string;
  children: ReactNode;
  /** Whether it steps aside on a post's own page on a phone, where the box to reply is. */
  onPost?: "hide";
}) {
  const compose = useContext(ChromeContext)?.compose;
  if (!compose) {
    return null;
  }
  return (
    <button
      type="button"
      aria-label="Compose"
      onClick={compose}
      className={className}
      {...(onPost ? { "data-on-post": onPost } : {})}
    >
      {children}
    </button>
  );
}

export function useChrome() {
  return useContext(ChromeContext);
}

/**
 * Whether to draw what's only for show: a longer menu, small print, a search box that looks nothing
 * up. It's a feature (`decor`), so a study can turn it off, and it needs the page around it.
 */
export function useDecor() {
  const on = useFeature("decor");
  return useChrome() !== null && on;
}

/** Whether one thing that's for show is drawn: the feature is on, and the study hasn't hidden it. */
export function useDecorShown(id: string) {
  const decor = useDecor();
  const hidden = usePlatform().decor?.hide.includes(id) ?? false;
  return decor && !hidden;
}

/**
 * Whether a control that names a site page opens it (`shown`), isn't drawn (`hidden`), or stays as
 * it was before site pages (`absent`): a preview page the version has no file for, as in a version
 * saved before preview pages, keeps its notice (or its real page from `go`).
 */
function pageState(
  sitePage: NonNullable<Chrome["sitePage"]>,
  page: string,
): "shown" | "hidden" | "absent" {
  if (sitePage.keys.has(page)) return "shown";
  if (isPreviewPageKey(page) && !sitePage.hidden.has(page)) return "absent";
  return "hidden";
}

/**
 * What a control from `DECOR_ITEMS` opens: a link drawn by `render`, nothing at all (`hidden`) for
 * a page this condition hides, or null where it's for show.
 */
function openerFor(
  chrome: Chrome | null,
  item: DecorItem | undefined,
): ((className: string, children: ReactNode) => ReactNode) | "hidden" | null {
  const sitePage = chrome?.sitePage;
  if (sitePage && item?.page) {
    const { key, page } = item;
    const state = pageState(sitePage, page);
    if (state === "shown") {
      return (className, children) => sitePage.render(page, key, className, children);
    }
    if (state === "hidden") {
      return "hidden";
    }
  }
  return (item?.opens && chrome?.go[item.opens]) || null;
}

/**
 * Whether `Decor` draws anything for this key: it's shown, and it doesn't name a site page this
 * condition hides. A list holding only such a control can leave itself out when it's false.
 */
export function useDecorDrawn(id: string) {
  const { layout } = usePlatform();
  const chrome = useChrome();
  const shown = useDecorShown(id);
  const item = DECOR_ITEMS[layout].find(({ key }) => key === id);
  return shown && openerFor(chrome, item) !== "hidden";
}

/** What pressing something for show does: says it isn't available, and has it recorded. */
function usePress() {
  const say = useContext(NoticeContext);
  const chrome = useChrome();
  return (key: string, label: string) => {
    say(label);
    chrome?.onDecor?.(key, label);
  };
}

/**
 * Something a real site of this kind would have here, from the list in `DECOR_ITEMS`. Where the
 * study has a real page for it, it's a link to that page, and where it names a site page this
 * condition hides, it isn't drawn. Otherwise pressing it says it isn't available right now, as a
 * real site would of a part that's down, and the press is recorded. A study can hide any of them.
 * One that's only for show is marked `data-decor`, so tests can tell.
 */
export function Decor({
  id,
  children,
  className = "",
  iconOnly = false,
}: {
  /** Its key in this layout's list. */
  id: string;
  children: ReactNode;
  className?: string;
  /** Whether it's drawn as an icon alone, and so needs its name for a screen reader. */
  iconOnly?: boolean;
}) {
  const { layout } = usePlatform();
  const chrome = useChrome();
  const shown = useDecorShown(id);
  const press = usePress();
  if (!shown) {
    return null;
  }
  const item = DECOR_ITEMS[layout].find(({ key }) => key === id);
  const label = item?.label ?? id;
  const real = openerFor(chrome, item);
  if (real === "hidden") {
    return null;
  }
  if (real) {
    return real(
      className,
      <>
        {children}
        {iconOnly && <span className="sr-only">{label}</span>}
      </>,
    );
  }
  return (
    <button
      type="button"
      data-decor={id}
      onClick={() => press(id, label)}
      className={`cursor-pointer text-left ${className}`}
      {...(iconOnly ? { "aria-label": label, title: label } : {})}
    >
      {children}
    </button>
  );
}

/**
 * What a study added of its own, for a layout's menu. One that names a site page opens it,
 * and isn't drawn where this condition doesn't have that page. The rest do what the others do: say
 * they aren't available, and are recorded. A layout says how to draw one, since a rail of icons has no room for words.
 */
export function AddedDecor({
  className = "",
  render,
}: {
  className?: string;
  render: (label: string) => ReactNode;
}) {
  const platformDecor = usePlatform().decor;
  const added = platformDecor?.add ?? [];
  const sitePage = useChrome()?.sitePage;
  const decor = useDecor();
  const press = usePress();
  if (!decor) {
    return null;
  }
  return added.map((label) => {
    const page = platformDecor?.pages?.[label];
    const state = sitePage && page ? pageState(sitePage, page) : "absent";
    // A page hidden in this condition takes its control with it, as for the site's own controls.
    if (state === "hidden") {
      return null;
    }
    if (sitePage && page && state === "shown") {
      const link = sitePage.render(page, addedDecorKey(label), className, render(label));
      // Named by its label, as the button below is, since a rail of icons draws only its mark.
      return isValidElement(link) ? (
        cloneElement(link as ReactElement<Record<string, unknown>>, {
          key: label,
          "aria-label": label,
          title: label,
        })
      ) : (
        <Fragment key={label}>{link}</Fragment>
      );
    }
    return (
      <button
        key={label}
        type="button"
        data-decor={addedDecorKey(label)}
        title={label}
        onClick={() => press(addedDecorKey(label), label)}
        className={`cursor-pointer text-left ${className}`}
      >
        {render(label)}
      </button>
    );
  });
}

/** A plain mark for something a study added, which has no icon of its own: its first letter. */
export function AddedMark({ label, className = "h-8 w-8" }: { label: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-bold text-accent ${className}`}
    >
      {label.charAt(0).toUpperCase()}
    </span>
  );
}

/** A search box. It looks something up where the platform can, and otherwise is for show. */
export function SearchBox({
  placeholder,
  className = "",
  inputClassName = "",
}: {
  placeholder: string;
  className?: string;
  inputClassName?: string;
}) {
  const chrome = useChrome();
  const [words, setWords] = useState("");
  const shown = useDecorShown("search");
  const press = usePress();
  // A study that hides it for show still has it where it really looks something up.
  if (!chrome || (!shown && !chrome.onSearch)) {
    return null;
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!words.trim()) {
      return;
    }
    if (chrome.onSearch) {
      chrome.onSearch(words.trim());
      // The search page has its own box, so this one would otherwise go on showing the first
      // search after more were made there, and on every page after.
      setWords("");
    } else {
      press("search", "Search");
    }
  };
  return (
    <form onSubmit={submit} className={`relative ${className}`}>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-stone-500" />
      <input
        type="search"
        aria-label="Search"
        placeholder={placeholder}
        value={words}
        onChange={(event) => setWords(event.target.value)}
        className={`w-full min-w-0 py-2 pr-3 pl-9 text-sm outline-none placeholder:text-stone-500 ${inputClassName}`}
      />
    </form>
  );
}

/**
 * A magnifying glass that opens the search page, for where a layout has no room for the box. Only
 * where the study has search: without it, there's nothing to open.
 */
export function SearchButton({ className }: { className: string }) {
  const searchPage = useChrome()?.searchPage;
  if (!searchPage) {
    return null;
  }
  return searchPage(
    className,
    <>
      <SearchIcon className="h-6 w-6" />
      <span className="sr-only">Search</span>
    </>,
  );
}

/**
 * The small print a real site has at the bottom of a column, from this layout's list: words that
 * are for show, links to the study's own pages where it has them, and a line with the year.
 */
export function SmallPrint({ className = "", owner }: { className?: string; owner?: string }) {
  const chrome = useChrome();
  const decor = useDecor();
  const { layout } = usePlatform();
  if (!chrome) {
    return null;
  }
  const words = DECOR_ITEMS[layout].filter(({ where }) => where === "Small print");
  // With what's for show turned off, the study's own pages are still worth a link.
  const shown = decor
    ? words
    : words.filter((item) => typeof openerFor(chrome, item) === "function");
  if (shown.length === 0) {
    return null;
  }
  return (
    <footer className={`text-xs leading-relaxed text-stone-500 ${className}`}>
      <p className="flex flex-wrap gap-x-2">
        {shown.map((item) => {
          if (decor) {
            return (
              <Decor key={item.key} id={item.key} className="hover:underline">
                {item.label}
              </Decor>
            );
          }
          const open = openerFor(chrome, item);
          return (
            <span key={item.key}>
              {typeof open === "function" && open("hover:underline", item.label)}
            </span>
          );
        })}
      </p>
      {decor && (
        <p className="mt-2">
          {owner ?? chrome.siteName} © {new Date().getFullYear()}
        </p>
      )}
    </footer>
  );
}

/**
 * A place for messages in the corner, as these sites have. It opens the Messages page where the
 * platform has direct messages, and is for show where it doesn't.
 */
export function MessagesDock({ label, className }: { label: string; className: string }) {
  const chrome = useChrome();
  const shown = useDecorShown("corner");
  const press = usePress();
  if (!chrome?.viewer || !shown) {
    return null;
  }
  const inside = (
    <>
      <Avatar seed={chrome.viewer.username} url={chrome.viewer.pictureUrl} size="h-7 w-7" />
      <span className="font-semibold">{label}</span>
      {chrome.messages && chrome.messages.unread > 0 && (
        <span className="rounded-full bg-like px-1.5 text-xs leading-5 text-white">
          {chrome.messages.unread}
        </span>
      )}
    </>
  );
  return (
    // Only where there's room. On a phone it would sit on top of the posts.
    <div className="fixed right-4 bottom-0 z-20 hidden lg:block">
      {chrome.messages ? (
        chrome.messages.render(className, inside)
      ) : (
        <button
          type="button"
          data-decor="corner"
          onClick={() => press("corner", label)}
          className={`cursor-pointer text-left ${className}`}
        >
          {inside}
        </button>
      )}
    </div>
  );
}
