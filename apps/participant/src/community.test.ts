import { describe, expect, it } from "vitest";
import { ApiError, type CommunityView } from "./api.ts";
import { communityProblem, withChoice } from "./community.ts";

const VIEW: CommunityView = {
  name: "Council",
  residents: [],
  motions: [],
  votes: [
    {
      id: "v1",
      title: "Limits",
      items: [{ id: "rate", text: "How often?", choices: [{ id: "one", text: "Once" }] }],
      closesAt: "2026-12-03T12:00:00.000Z",
      state: "open",
      mine: { other: "x" },
    },
    {
      id: "v2",
      title: "Other",
      items: [],
      closesAt: "2026-12-03T12:00:00.000Z",
      state: "open",
      mine: {},
    },
  ],
};

describe("a choice on the Community page", () => {
  it("shows at once, in that vote and item only, keeping the person's other choices", () => {
    const next = withChoice(VIEW, "v1", "rate", "one");
    expect(next.votes[0]?.mine).toEqual({ other: "x", rate: "one" });
    expect(next.votes[1]?.mine).toEqual({});
    expect(VIEW.votes[0]?.mine).toEqual({ other: "x" });
  });
});

describe("what the Community page says when it can't load", () => {
  it("says there's no such page only when the site says so", () => {
    expect(communityProblem(new ApiError(404, "no"))).toBe("This site has no such page.");
  });

  it("says the page didn't load, to try again, for anything else", () => {
    expect(communityProblem(new TypeError("Failed to fetch"))).toBe(
      "The page didn't load. Check your connection and try again.",
    );
    expect(communityProblem(new ApiError(500, "boom"))).toBe(
      "The page didn't load. Check your connection and try again.",
    );
  });
});
