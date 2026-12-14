import { Link, useRouter } from "@tanstack/react-router";
import { pressedLabel } from "@truman3/core";
import { PreviewItemView, PreviewPageBody } from "@truman3/ui";
import { useEffect, useRef } from "react";
import type { PreviewSitePageData } from "../api.ts";
import { BackBar } from "../components/BackBar.tsx";
import { track } from "../tracking.ts";
import { usePageVisit } from "../use-page-visit.ts";

/**
 * A preview page of the site, such as Marketplace or Video: a feature the site only shows for
 * look. A banner, sample items in the page's look, and at `/site/{page}/{item}` an item's view,
 * whose buttons say it isn't open yet. Opening the page, each item, and each button press are
 * recorded. The page and its items are one visit, so opening an item isn't leaving the page, and
 * coming back from one returns to the same place in the list.
 */
export function PreviewSitePage({
  page,
  preview,
  from,
  item,
}: {
  page: string;
  preview: PreviewSitePageData;
  from: string;
  /** The item opened, by its id, or undefined for the list. */
  item: string | undefined;
}) {
  usePageVisit(page, "preview", from, true);
  const router = useRouter();
  /** How far down the list they were when they opened an item, to go back to. */
  const listScroll = useRef<number | null>(null);

  // The router puts each page it shows at the top once it's drawn, so going back to the list
  // waits for that and then returns to where they were.
  useEffect(
    () =>
      router.subscribe("onRendered", (event) => {
        if (listScroll.current !== null && event.toLocation.pathname === `/site/${page}`) {
          window.scrollTo({ top: listScroll.current });
          listScroll.current = null;
        }
      }),
    [router, page],
  );

  if (item !== undefined) {
    const opened = preview.items.find(({ id }) => id === item);
    return (
      <div className="mx-auto max-w-2xl">
        <BackBar title={preview.title} />
        {opened ? (
          <PreviewItemView
            look={preview.look}
            item={opened}
            actions={preview.actions}
            notice={preview.notice}
            onAction={(action, label) =>
              track({
                type: "site_page.action_pressed",
                // A label with a long site name filled in is cut, so the press is still recorded.
                payload: { page, item: opened.id, action, label: pressedLabel(label) },
              })
            }
          />
        ) : (
          <p className="bg-white p-6 sm:rounded-lg sm:shadow-sm">This isn't available.</p>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <BackBar title={preview.title} />
      <PreviewPageBody
        page={page}
        look={preview.look}
        banner={preview.banner}
        items={preview.items}
        open={(shown, position, className, children) => (
          <Link
            to="/site/$page/$item"
            params={{ page, item: shown.id }}
            search={{ from }}
            className={className}
            onClick={() => {
              listScroll.current = window.scrollY;
              track({
                type: "site_page.item_opened",
                payload: { page, item: shown.id, position },
              });
            }}
          >
            {children}
          </Link>
        )}
      />
    </div>
  );
}
