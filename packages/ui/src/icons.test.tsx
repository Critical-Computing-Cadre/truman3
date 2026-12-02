import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LinkIcon } from "./icons.tsx";

afterEach(cleanup);

const drawn = (name: string) => render(<LinkIcon name={name} />).container.innerHTML;

describe("the icons beside page links", () => {
  it("draws the Community page (ADR 122) differently from Spaces, so the two aren't confused", () => {
    expect(drawn("community")).not.toBe(drawn("spaces"));
  });
});
