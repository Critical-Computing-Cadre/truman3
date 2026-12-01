import { describe, expect, it } from "vitest";
import { countsEveryone, isFolded } from "./reactions.ts";

describe("countsEveryone", () => {
  it("counts everyone's reactions in a shared world unless the study says otherwise", () => {
    expect(countsEveryone("shared", {})).toBe(true);
    expect(countsEveryone("shared", { reactions: "everyone" })).toBe(true);
  });

  it("counts only each person's own when the study says so", () => {
    expect(countsEveryone("shared", { reactions: "own" })).toBe(false);
  });

  it("has nobody else to count in a world of one", () => {
    expect(countsEveryone("solo", { reactions: "everyone" })).toBe(false);
    expect(countsEveryone("solo", {})).toBe(false);
  });
});

describe("isFolded", () => {
  it("folds a comment whose score is below the line", () => {
    expect(isFolded({ ups: 1, downs: 4 }, -2)).toBe(true);
  });

  it("doesn't fold a comment whose score is at the line", () => {
    expect(isFolded({ ups: 1, downs: 3 }, -2)).toBe(false);
  });

  it("folds nothing when the study sets no line", () => {
    expect(isFolded({ ups: 0, downs: 9 }, undefined)).toBe(false);
  });

  it("doesn't fold a comment that's already covered", () => {
    expect(isFolded({ ups: 0, downs: 9, removed: {} }, 0)).toBe(false);
    expect(isFolded({ ups: 0, downs: 9, labels: [{}] }, 0)).toBe(false);
  });

  it("folds a comment with an empty list of labels", () => {
    expect(isFolded({ ups: 0, downs: 9, labels: [] }, 0)).toBe(true);
  });
});
