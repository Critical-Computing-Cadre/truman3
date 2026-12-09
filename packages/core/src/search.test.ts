import { describe, expect, it } from "vitest";
import { matchesSearch, searchWords } from "./search.ts";

describe("searchWords", () => {
  it("lowercases and splits on anything that isn't a letter or digit", () => {
    expect(searchWords("  Bake   SALE! ")).toEqual(["bake", "sale"]);
  });
  it("takes accents off", () => {
    expect(searchWords("Café")).toEqual(["cafe"]);
  });
  it("finds nothing in punctuation", () => {
    expect(searchWords("!!!")).toEqual([]);
  });
});

describe("matchesSearch", () => {
  it("needs every word, in any order", () => {
    expect(matchesSearch("The bake sale is Friday", "sale bake")).toBe(true);
    expect(matchesSearch("The bake sale is Friday", "sale concert")).toBe(false);
  });
  it("needs each query word to start a word in the text", () => {
    expect(matchesSearch("Wholesale prices", "sale")).toBe(false);
    expect(matchesSearch("Sales up", "sale")).toBe(true);
  });
  it("ignores case and accents on both sides", () => {
    expect(matchesSearch("Meet at the café", "CAFE")).toBe(true);
    expect(matchesSearch("Meet at the cafe", "café")).toBe(true);
  });
  it("matches nothing for an empty search", () => {
    expect(matchesSearch("anything", "")).toBe(false);
  });
});
