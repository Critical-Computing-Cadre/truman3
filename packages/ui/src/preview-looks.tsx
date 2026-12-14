import type { LayoutKey } from "@truman3/core";
import { type ReactNode, useState } from "react";
import { Avatar } from "./Avatar.tsx";
import { usePlatform } from "./platform.tsx";

/**
 * How a preview page shows its items (preview-pages.ts in core): a grid of cards, video
 * thumbnails, or a list. The look comes with the page, and each follows the kind of site's own
 * styling: cards on a gray page where its posts are on cards, hairlines on a white page elsewhere.
 */
export type PreviewLook = "cards" | "thumbnails" | "list";

/** One sample item on a preview page, as the participant app gets it. */
export interface PreviewItem {
  id: string;
  title: string;
  subtitle: string | null;
  /** The price on a card, the length on a thumbnail, the date on a list line. */
  badge: string | null;
  pictureUrl: string | null;
  /** Shown on a tile in the site's color, where there's no picture. */
  emoji: string | null;
  detail: string | null;
  /** The seller or creator, or null for no one. */
  by: { username: string; name: string; pictureUrl: string | null } | null;
}

/** Draws an item as something to press that opens it, at its place in the list, from 0. */
export type OpenItem = (
  item: PreviewItem,
  position: number,
  className: string,
  children: ReactNode,
) => ReactNode;

/** Pages whose videos stand up, as a phone holds them: the short-video ones. */
const STANDING = new Set(["reels", "shorts", "live"]);

/** Whether this kind of site puts things on cards on a gray page, rather than on a white one. */
function boxed(layout: LayoutKey) {
  return layout === "classic" || layout === "forum";
}

/** The white area a list or an item's view sits on, as the kind of site draws its posts. */
function surface(layout: LayoutKey) {
  if (layout === "classic") return "bg-white sm:rounded-lg sm:shadow-sm";
  if (layout === "forum") return "border-y border-stone-200 bg-white sm:rounded-xl sm:border";
  return "bg-white";
}

/**
 * An item's picture, or where it has none, its emoji large on a soft tile in the site's color, or
 * a plain tile. `data-tile` says which, for tests.
 */
function Tile({
  item,
  className,
  emojiSize,
  contain = false,
}: {
  item: PreviewItem;
  className: string;
  emojiSize: string;
  /**
   * Whether the whole picture shows, on black, rather than filling the tile. The picture is then
   * as tall as it needs, up to most of the screen, and the tile fits around it.
   */
  contain?: boolean;
}) {
  if (item.pictureUrl) {
    return (
      <span
        data-tile="picture"
        className={`block overflow-hidden ${contain ? "bg-[#000]" : "bg-stone-200"} ${className}`}
      >
        <img
          src={item.pictureUrl}
          alt=""
          loading="lazy"
          className={
            contain ? "block max-h-[70vh] w-full object-contain" : "h-full w-full object-cover"
          }
        />
      </span>
    );
  }
  if (item.emoji) {
    return (
      <span
        data-tile="emoji"
        aria-hidden="true"
        className={`flex items-center justify-center bg-accent-soft leading-none ${emojiSize} ${className}`}
      >
        {item.emoji}
      </span>
    );
  }
  return (
    <span data-tile="plain" aria-hidden="true" className={`block bg-accent-soft ${className}`} />
  );
}

/** The banner across the top of a preview page. */
function Banner({ text }: { text: string }) {
  return (
    <p
      role="note"
      className="bg-accent-soft px-4 py-3 text-sm leading-relaxed text-stone-900 sm:rounded-lg"
    >
      {text}
    </p>
  );
}

function Cards({ items, open }: { items: PreviewItem[]; open: OpenItem }) {
  const { layout } = usePlatform();
  const box = boxed(layout);
  return (
    <ul className="grid grid-cols-2 gap-2 px-2 sm:grid-cols-3 sm:gap-3 sm:px-0">
      {items.map((item, position) => (
        <li key={item.id} className="min-w-0">
          {open(
            item,
            position,
            `block h-full min-w-0 overflow-hidden ${box ? "rounded-lg bg-white shadow-sm hover:shadow-md" : "rounded-lg hover:opacity-90"}`,
            <>
              <Tile
                item={item}
                className={`aspect-square w-full ${box ? "" : "rounded-lg"}`}
                emojiSize="text-5xl"
              />
              <span className={`block ${box ? "p-2.5" : "px-0.5 pt-1.5 pb-2"}`}>
                {item.badge && (
                  <span className="block font-semibold break-words">{item.badge}</span>
                )}
                <span className="block text-sm leading-snug break-words">{item.title}</span>
                {item.subtitle && (
                  <span className="mt-0.5 block text-xs break-words text-stone-500">
                    {item.subtitle}
                  </span>
                )}
              </span>
            </>,
          )}
        </li>
      ))}
    </ul>
  );
}

function Thumbnails({ page, items, open }: { page: string; items: PreviewItem[]; open: OpenItem }) {
  const standing = STANDING.has(page);
  return (
    <ul
      className={`grid gap-x-3 gap-y-5 px-3 sm:px-0 ${standing ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2"}`}
    >
      {items.map((item, position) => (
        <li key={item.id} className="min-w-0">
          {open(
            item,
            position,
            "block min-w-0 rounded-xl hover:opacity-90",
            <>
              <span className="relative block">
                <Tile
                  item={item}
                  className={`w-full rounded-xl ${standing ? "aspect-[9/16]" : "aspect-video"}`}
                  emojiSize={standing ? "text-5xl" : "text-6xl"}
                />
                {item.badge && (
                  <span className="absolute right-1.5 bottom-1.5 max-w-[80%] rounded bg-[#000]/80 px-1.5 py-0.5 text-xs font-medium break-words text-[#fff]">
                    {item.badge}
                  </span>
                )}
              </span>
              <span className="mt-2 flex gap-2.5">
                {item.by && !standing && (
                  <Avatar seed={item.by.username} url={item.by.pictureUrl} size="h-9 w-9" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block leading-snug font-semibold break-words">{item.title}</span>
                  {item.by && (
                    <span className="mt-0.5 block text-sm break-words text-stone-500">
                      {item.by.name}
                    </span>
                  )}
                  {item.subtitle && (
                    <span className="block text-sm break-words text-stone-500">
                      {item.subtitle}
                    </span>
                  )}
                </span>
              </span>
            </>,
          )}
        </li>
      ))}
    </ul>
  );
}

function List({ items, open }: { items: PreviewItem[]; open: OpenItem }) {
  const { layout } = usePlatform();
  return (
    <ul className={`divide-y divide-stone-200 overflow-hidden ${surface(layout)}`}>
      {items.map((item, position) => (
        <li key={item.id}>
          {open(
            item,
            position,
            "flex min-w-0 items-start gap-3 px-4 py-3 hover:bg-stone-50",
            <>
              <Tile item={item} className="h-14 w-14 shrink-0 rounded-lg" emojiSize="text-2xl" />
              <span className="min-w-0 flex-1">
                {item.badge && (
                  <span className="block text-xs font-semibold tracking-wide break-words text-accent uppercase">
                    {item.badge}
                  </span>
                )}
                <span className="block leading-snug font-semibold break-words">{item.title}</span>
                {item.subtitle && (
                  <span className="mt-0.5 block text-sm break-words text-stone-500">
                    {item.subtitle}
                  </span>
                )}
              </span>
            </>,
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A preview page under its back bar: the banner, where it has one, and its items in the page's
 * look. `open` draws each item as something to press that opens it.
 */
export function PreviewPageBody({
  page,
  look,
  banner,
  items,
  open,
}: {
  page: string;
  look: PreviewLook;
  banner: string | null;
  items: PreviewItem[];
  open: OpenItem;
}) {
  return (
    <div className="flex flex-col gap-3 pb-6 sm:gap-4" data-testid="preview-page">
      {banner && <Banner text={banner} />}
      {items.length === 0 ? (
        <p className="px-4 py-10 text-center text-stone-500">Nothing here yet.</p>
      ) : look === "cards" ? (
        <Cards items={items} open={open} />
      ) : look === "thumbnails" ? (
        <Thumbnails page={page} items={items} open={open} />
      ) : (
        <List items={items} open={open} />
      )}
    </div>
  );
}

/**
 * One item of a preview page, opened: its picture, words, who it's by, and one or two buttons.
 * Pressing a button shows the page's notice under the buttons, that this isn't open yet, and
 * `onAction` is told which button, from 0, and its words.
 */
export function PreviewItemView({
  look,
  item,
  actions,
  notice,
  onAction,
}: {
  look: PreviewLook;
  item: PreviewItem;
  actions: string[];
  notice: string;
  onAction: (action: number, label: string) => void;
}) {
  const { layout } = usePlatform();
  const [pressed, setPressed] = useState(false);
  return (
    <article className={`overflow-hidden ${surface(layout)}`} data-testid="preview-item">
      <Tile
        item={item}
        className={
          item.pictureUrl
            ? "w-full"
            : look === "list"
              ? "aspect-[3/1] w-full"
              : "aspect-video w-full"
        }
        emojiSize="text-7xl"
        contain
      />
      <div className="space-y-3 p-4">
        <div>
          {look === "list" && item.badge && (
            <p className="text-sm font-semibold tracking-wide break-words text-accent uppercase">
              {item.badge}
            </p>
          )}
          <h2 className="text-xl leading-snug font-semibold break-words">{item.title}</h2>
          {look === "cards" && item.badge && (
            <p className="mt-1 text-lg font-semibold break-words">{item.badge}</p>
          )}
          {look === "thumbnails" && item.badge && (
            <p className="mt-1 text-sm break-words text-stone-500">{item.badge}</p>
          )}
          {item.subtitle && (
            <p className="mt-1 text-sm break-words text-stone-500">{item.subtitle}</p>
          )}
        </div>
        {item.by && (
          <p className="flex items-center gap-2.5">
            <Avatar seed={item.by.username} url={item.by.pictureUrl} size="h-9 w-9" />
            <span className="min-w-0">
              <span className="block font-medium break-words">{item.by.name}</span>
              <span className="block text-sm break-words text-stone-500">@{item.by.username}</span>
            </span>
          </p>
        )}
        {item.detail && (
          <p className="leading-relaxed break-words whitespace-pre-wrap">{item.detail}</p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {actions.map((label, action) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: a page's buttons don't move, and two can share words
              key={action}
              type="button"
              onClick={() => {
                setPressed(true);
                onAction(action, label);
              }}
              className={`min-h-10 flex-1 rounded-lg px-4 py-2 font-semibold break-words sm:flex-none ${action === 0 ? "bg-accent-fill text-on-accent hover:opacity-90" : "bg-stone-200 text-stone-900 hover:bg-stone-300"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {/* There from the start, so a screen reader says the notice when it appears. */}
        <p role="status" className="text-sm text-stone-600 empty:hidden">
          {pressed ? notice : ""}
        </p>
      </div>
    </article>
  );
}
