import { describe, expect, it } from "vitest";
import { foldBelowFrom, REACTION_CHOICES, sharesWorlds } from "./reactions-settings.ts";

describe("whose reactions count", () => {
  it("offers everyone's in the world first, which is the default, then each person's own", () => {
    expect(REACTION_CHOICES.map(({ value, label }) => ({ value, label }))).toEqual([
      { value: "everyone", label: "Everyone's in the world" },
      { value: "own", label: "Only each person's own" },
    ]);
  });

  it("only means something when participants share worlds or residents are seated in made ones", () => {
    expect(sharesWorlds(undefined)).toBe(false);
    expect(sharesWorlds({ size: 6, waitMinutes: 10 })).toBe(true);
    expect(sharesWorlds({ made: "on-request" })).toBe(true);
  });
});

describe("the score to fold comments below", () => {
  it("saves a whole number, negative ones too", () => {
    expect(foldBelowFrom("-3")).toBe(-3);
    expect(foldBelowFrom("0")).toBe(0);
    expect(foldBelowFrom("5")).toBe(5);
  });

  it("clears when emptied, so nothing folds", () => {
    expect(foldBelowFrom("")).toBeUndefined();
    expect(foldBelowFrom("  ")).toBeUndefined();
  });

  it("drops a fraction, and keeps within what a study can save", () => {
    expect(foldBelowFrom("-2.7")).toBe(-2);
    expect(foldBelowFrom("5000")).toBe(1000);
    expect(foldBelowFrom("-5000")).toBe(-1000);
    expect(foldBelowFrom("abc")).toBeUndefined();
  });
});
