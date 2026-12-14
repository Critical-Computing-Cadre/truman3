// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { FeedPost } from "@truman3/core";
import { PostAdLabel, SitePagesAdLabel } from "@truman3/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type FlowState, sitePageQuery } from "../api.ts";
import { AdWhyProvider } from "./AdWhyProvider.tsx";

vi.mock("../tracking.ts", () => ({ track: () => undefined }));

const post = (adWhy?: string): FeedPost => ({
  id: "p1",
  author: { username: "acme", name: "Acme", pictureUrl: null, isViewer: false },
  body: "Buy",
  attachments: [],
  at: new Date().toISOString(),
  likes: 0,
  liked: false,
  ups: 0,
  downs: 0,
  vote: null,
  flagged: false,
  commentCount: 0,
  comments: [],
  ad: "Sponsored",
  ...(adWhy ? { adWhy } : {}),
});

type Page = NonNullable<FlowState["site"]["pages"]>[number];
const WHY: Page = { key: "ad-why", title: "Why am I seeing this ad?", kind: "written" };
const PREFERENCES: Page = { key: "ad-preferences", title: "Ad preferences", kind: "settings" };

/** An ad post in the feed of a condition with these pages, as the participant app draws it. */
async function draw(pages: Page[] | null, ad: FeedPost, adLabels = true) {
  const flow = { site: { pages, adLabels } } as unknown as FlowState;
  const client = new QueryClient();
  client.setQueryData(sitePageQuery("ad-why").queryKey, {
    kind: "written",
    key: "ad-why",
    title: "Why am I seeing this ad?",
    text: "Businesses pay Commons to show ads.",
  });
  const root = createRootRoute({
    component: () => (
      <AdWhyProvider flow={flow}>
        <PostAdLabel post={ad} />
        <div data-testid="video">
          <SitePagesAdLabel post={ad} />
        </div>
      </AdWhyProvider>
    ),
  });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/site/$page", component: () => null }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  render(
    <QueryClientProvider client={client}>
      {/* The router's types are main.tsx's; this one has only what the sheet links to. */}
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  await screen.findAllByTestId("ad-label");
}

describe("explaining an ad, by what pages the condition has", () => {
  afterEach(cleanup);

  it("leaves the label a plain chip where the condition hasn't the ad-why page", async () => {
    // Even for an ad with its own text: hiding the page removes the control.
    await draw([PREFERENCES], post("Acme paid Commons for this."));
    expect(screen.queryByRole("button", { name: "Sponsored" })).toBeNull();
    expect(screen.getAllByTestId("ad-label")[0]?.textContent).toBe("Sponsored");
  });

  it("opens the page's text, with no Ad preferences link where that page isn't there", async () => {
    await draw([WHY], post());
    fireEvent.click(screen.getAllByRole("button", { name: "Sponsored" })[0] as HTMLElement);
    const sheet = screen.getByRole("dialog", { name: "Why am I seeing this ad?" });
    expect(sheet.textContent).toContain("Businesses pay Commons to show ads.");
    expect(screen.queryByRole("link", { name: "Ad preferences" })).toBeNull();
  });

  it("opens the ad's own text instead, with the link where both pages are there", async () => {
    await draw([WHY, PREFERENCES], post("Acme paid Commons for this."));
    fireEvent.click(screen.getAllByRole("button", { name: "Sponsored" })[0] as HTMLElement);
    const sheet = screen.getByRole("dialog", { name: "Why am I seeing this ad?" });
    expect(sheet.textContent).toContain("Acme paid Commons for this.");
    expect(sheet.textContent).not.toContain("Businesses pay");
    const link = screen.getByRole("link", { name: "Ad preferences" });
    expect(link.getAttribute("href")).toBe("/site/ad-preferences?from=ad-why");
  });

  it("draws Video's label only where the version says to", async () => {
    await draw([WHY], post(), false);
    expect(within(screen.getByTestId("video")).queryByTestId("ad-label")).toBeNull();
    cleanup();
    await draw([WHY], post(), true);
    expect(
      within(screen.getByTestId("video")).getByRole("button", { name: "Sponsored" }),
    ).toBeTruthy();
  });
});
