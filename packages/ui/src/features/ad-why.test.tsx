import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { FeedPost } from "@truman3/core";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  AdLabel,
  type AdWhy,
  AdWhyContext,
  AdWhySheet,
  SitePagesAdLabel,
  whyFor,
} from "./ad-why.tsx";

afterEach(cleanup);

function Harness({ preferences }: { preferences?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AdLabel label="Sponsored" why="Because." advertiser="Acme" onOpen={() => setOpen(true)} />
      {open && (
        <AdWhySheet advertiser="Acme" onClose={() => setOpen(false)} preferences={preferences}>
          <p>Because.</p>
        </AdWhySheet>
      )}
    </>
  );
}

describe("the ad label", () => {
  it("is a plain chip with no why", () => {
    render(<AdLabel label="Sponsored" why={null} advertiser="Acme" onOpen={() => {}} />);
    expect(screen.getByTestId("ad-label").textContent).toBe("Sponsored");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is a button with a why, and presses open", () => {
    let opened = 0;
    render(<AdLabel label="Sponsored" why="Because." advertiser="Acme" onOpen={() => opened++} />);
    fireEvent.click(screen.getByRole("button", { name: "Sponsored" }));
    expect(opened).toBe(1);
  });

  it("says what pressing it does, and still reads as its label", () => {
    render(<AdLabel label="Sponsored" why="Because." advertiser="Acme" onOpen={() => {}} />);
    const label = screen.getByRole("button", {
      name: "Sponsored",
      description: "Why am I seeing this ad?",
    });
    expect(label.textContent).toBe("Sponsored");
    // Said by a description of its own, not only by `title`, which touch screens never show and
    // some screen readers don't read.
    const described = document.getElementById(label.getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toBe("Why am I seeing this ad?");
  });
});

const adWhy = (pageText: string | null, adLabels = true): AdWhy => ({
  pageText,
  adLabels,
  open: () => {},
  openKey: null,
});

describe("what explains an ad", () => {
  it("is nothing without the page, even for an ad with its own text", () => {
    expect(whyFor(adWhy(null), "Acme paid for this.")).toBeNull();
    expect(whyFor(null, "Acme paid for this.")).toBeNull();
  });

  it("is the ad's own text where the page is there", () => {
    expect(whyFor(adWhy("Businesses pay."), "Acme paid for this.")).toBe("Acme paid for this.");
  });

  it("is the page's text for an ad with none of its own", () => {
    expect(whyFor(adWhy("Businesses pay."), undefined)).toBe("Businesses pay.");
    expect(whyFor(adWhy("Businesses pay."), null)).toBe("Businesses pay.");
  });

  it("is nothing with neither", () => {
    expect(whyFor(adWhy(null), undefined)).toBeNull();
  });
});

const AD: FeedPost = {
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
};

describe("the ad label on Video and Short video", () => {
  it("isn't drawn in a version saved before ads could explain themselves", () => {
    render(
      <AdWhyContext.Provider value={adWhy("Businesses pay.", false)}>
        <SitePagesAdLabel post={AD} />
      </AdWhyContext.Provider>,
    );
    expect(screen.queryByTestId("ad-label")).toBeNull();
  });

  it("is drawn in one saved since, and isn't drawn without site pages", () => {
    render(
      <AdWhyContext.Provider value={adWhy("Businesses pay.")}>
        <SitePagesAdLabel post={AD} />
      </AdWhyContext.Provider>,
    );
    expect(screen.getByRole("button", { name: "Sponsored" })).toBeTruthy();
    cleanup();
    render(<SitePagesAdLabel post={AD} />);
    expect(screen.queryByTestId("ad-label")).toBeNull();
  });
});

describe("the why sheet", () => {
  it("names the advertiser, shows the text, and has the preferences link only when given", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Sponsored" }));
    const sheet = screen.getByRole("dialog", { name: "Why am I seeing this ad?" });
    expect(sheet.textContent).toContain("This ad is from Acme.");
    expect(sheet.textContent).toContain("Because.");
    expect(screen.queryByRole("link", { name: "Ad preferences" })).toBeNull();
    cleanup();
    render(<Harness preferences={<a href="#prefs">Ad preferences</a>} />);
    fireEvent.click(screen.getByRole("button", { name: "Sponsored" }));
    expect(screen.getByRole("link", { name: "Ad preferences" })).toBeTruthy();
  });

  it("closes on Escape and returns focus to the label", () => {
    render(<Harness />);
    const label = screen.getByRole("button", { name: "Sponsored" });
    label.focus();
    fireEvent.click(label);
    expect(document.activeElement).not.toBe(label);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(label);
  });

  it("closes with the close button and returns focus to the label", () => {
    render(<Harness />);
    const label = screen.getByRole("button", { name: "Sponsored" });
    label.focus();
    fireEvent.click(label);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(label);
  });
});
