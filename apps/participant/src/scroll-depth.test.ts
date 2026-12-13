import { describe, expect, it } from "vitest";
import { scrollDepth } from "./scroll-depth.ts";

describe("scrollDepth", () => {
  it("is all the way down when the page fits on the screen", () => {
    expect(scrollDepth(0, 800, 800)).toBe(1);
    expect(scrollDepth(0, 800, 400)).toBe(1);
  });

  it("counts what has been on screen, from the top", () => {
    expect(scrollDepth(0, 800, 1600)).toBe(0.5);
    expect(scrollDepth(400, 800, 1600)).toBe(0.75);
    expect(scrollDepth(800, 800, 1600)).toBe(1);
  });

  it("is never above 1, even past the bottom, as a phone can bounce", () => {
    expect(scrollDepth(1200, 800, 1600)).toBe(1);
    expect(scrollDepth(-50, 800, 1600)).toBeGreaterThanOrEqual(0);
  });
});
