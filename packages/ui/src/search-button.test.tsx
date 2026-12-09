import { cleanup, render, screen, within } from "@testing-library/react";
import { type LayoutKey, TEMPLATES } from "@truman3/core";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { type Chrome, ChromeProvider } from "./chrome.tsx";
import { PageHeader } from "./PageFrames.tsx";
import { PlatformProvider } from "./platform.tsx";

const link = (className: string, children: ReactNode) => (
  <a href="/somewhere" className={className}>
    {children}
  </a>
);

function header(layout: LayoutKey, searchPage: Chrome["searchPage"]) {
  const chrome: Chrome = { siteName: "Demo", viewer: null, go: {}, searchPage };
  return render(
    <PlatformProvider platform={{ layout, features: TEMPLATES.classic.features }}>
      <ChromeProvider value={chrome}>
        <PageHeader
          renderBrand={(className) => <span className={className}>Demo</span>}
          home={{ key: "home", label: "Home", render: (className) => link(className, "Home") }}
          links={[]}
        />
      </ChromeProvider>
    </PlatformProvider>,
  );
}

/** Every layout with a search box, which some hide on a phone, so its top bar has an icon instead. */
const LAYOUTS: LayoutKey[] = ["classic", "forum", "short-posts", "photo", "video", "live"];

describe("the search button in the top bar", () => {
  afterEach(cleanup);

  it.each(LAYOUTS)("goes to the search page in %s, where search is on", (layout) => {
    const { container } = header(layout, (className, children) => (
      <a href="/search" className={className}>
        {children}
      </a>
    ));
    const bars = [...container.querySelectorAll<HTMLElement>('[data-bar="top"]')];
    expect(bars.length).toBeGreaterThan(0);
    const found = bars.flatMap((bar) => within(bar).queryAllByRole("link", { name: "Search" }));
    expect(found).toHaveLength(1);
    expect(found[0]?.getAttribute("href")).toBe("/search");
  });

  it.each(LAYOUTS)("isn't there in %s when search is off", (layout) => {
    header(layout, undefined);
    expect(screen.queryByRole("link", { name: "Search" })).toBeNull();
  });
});
