import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { AdLabel, AdWhySheet } from "./ad-why.tsx";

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
