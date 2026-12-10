import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { type Chrome, ChromeProvider, SearchBox } from "./chrome.tsx";

function box(onSearch: Chrome["onSearch"]) {
  const chrome: Chrome = { siteName: "Demo", viewer: null, go: {}, onSearch };
  render(
    <ChromeProvider value={chrome}>
      <SearchBox placeholder="Search Demo" />
    </ChromeProvider>,
  );
  return screen.getByRole<HTMLInputElement>("searchbox", { name: "Search" });
}

describe("the search box in the top bar", () => {
  afterEach(cleanup);

  it("hands the words on, then empties itself so it doesn't show an old search", () => {
    const searched: string[] = [];
    const input = box((words) => searched.push(words));
    fireEvent.change(input, { target: { value: "  pancakes " } });
    fireEvent.submit(input);
    expect(searched).toEqual(["pancakes"]);
    expect(input.value).toBe("");
  });

  it("does nothing with an empty search", () => {
    const searched: string[] = [];
    const input = box((words) => searched.push(words));
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input);
    expect(searched).toEqual([]);
  });
});
