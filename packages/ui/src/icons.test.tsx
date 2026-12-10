import { cleanup, render } from "@testing-library/react";
import { TEMPLATES } from "@truman3/core";
import { afterEach, describe, expect, it } from "vitest";
import { LinkIcon, SearchIcon } from "./icons.tsx";
import { PlatformProvider } from "./platform.tsx";

afterEach(cleanup);

const drawn = (name: string) => render(<LinkIcon name={name} />).container.innerHTML;

/** An icon drawn on a classic site, with search on or off. */
function drawnWith(name: string, search: boolean) {
  const features = { ...TEMPLATES.classic.features, search };
  return render(
    <PlatformProvider platform={{ layout: "classic", features }}>
      <LinkIcon name={name} />
    </PlatformProvider>,
  ).container.querySelector("svg")?.outerHTML;
}

const magnifier = () => render(<SearchIcon />).container.querySelector("svg")?.outerHTML;

describe("the icons beside page links", () => {
  it("draws the Community page (ADR 122) differently from Spaces, so the two aren't confused", () => {
    expect(drawn("community")).not.toBe(drawn("spaces"));
  });

  it("draws Explore as a compass where there's search, so it isn't a second magnifying glass", () => {
    expect(drawnWith("explore", true)).not.toBe(magnifier());
  });

  it("keeps Explore's magnifying glass where there's no search, so launched studies look the same", () => {
    expect(drawnWith("explore", false)).toBe(magnifier());
  });
});
