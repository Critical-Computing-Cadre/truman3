import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TEMPLATES } from "@truman3/core";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AddedDecor, type Chrome, ChromeProvider, Decor } from "./chrome.tsx";
import { PlatformProvider } from "./platform.tsx";

const features = TEMPLATES.forum.features;
const base: Chrome = { siteName: "Commons", viewer: null, go: {} };

/** Draws a page as a link that says which page and which control opened it. */
const sitePage = (keys: string[]): NonNullable<Chrome["sitePage"]> => ({
  keys: new Set(keys),
  render: (key: string, from: string, className: string, children: ReactNode) => (
    <a href={`/site/${key}?from=${from}`} className={className}>
      {children}
    </a>
  ),
});

function draw(chrome: Chrome, children: ReactNode, pages: Record<string, string> = {}) {
  const platform = {
    layout: "forum" as const,
    features,
    decor: { hide: [], add: ["Our story"], pages },
  };
  return render(
    <PlatformProvider platform={platform}>
      <ChromeProvider value={chrome}>{children}</ChromeProvider>
    </PlatformProvider>,
  );
}

describe("controls that open a written page", () => {
  afterEach(cleanup);

  it("a control for a page opens it, and says where it was opened from", () => {
    draw({ ...base, sitePage: sitePage(["about"]) }, <Decor id="about">About</Decor>);
    const link = screen.getByRole("link", { name: "About" });
    expect(link.getAttribute("href")).toBe("/site/about?from=about");
    expect(link.hasAttribute("data-decor")).toBe(false);
  });

  it("a control for a hidden page isn't drawn", () => {
    draw({ ...base, sitePage: sitePage(["help"]) }, <Decor id="about">About</Decor>);
    expect(screen.queryByText("About")).toBeNull();
  });

  it("without site pages, it's the notice it always was", () => {
    const onDecor = vi.fn();
    draw({ ...base, onDecor }, <Decor id="about">About</Decor>);
    fireEvent.click(screen.getByRole("button", { name: "About" }));
    expect(screen.getByRole("status").textContent).toBe(
      "About isn't available right now. Please try again later.",
    );
    expect(onDecor).toHaveBeenCalledWith("about", "About");
  });

  it("something a study added opens the page it names", () => {
    draw({ ...base, sitePage: sitePage(["our-story"]) }, <AddedDecor render={(label) => label} />, {
      "Our story": "our-story",
    });
    expect(screen.getByRole("link", { name: "Our story" }).getAttribute("href")).toBe(
      "/site/our-story?from=added-our-story",
    );
  });

  it("something a study added keeps its notice when its page isn't there", () => {
    const onDecor = vi.fn();
    draw(
      { ...base, onDecor, sitePage: sitePage(["about"]) },
      <AddedDecor render={(label) => label} />,
      { "Our story": "our-story" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Our story" }));
    expect(onDecor).toHaveBeenCalledWith("added-our-story", "Our story");
  });
});
