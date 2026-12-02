import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type CommunityView, communityQuery } from "./api.ts";
import { chooseMutation, communityProblem, withChoice } from "./community.ts";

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

describe("saving a choice", () => {
  const setUp = (send: (voteId: string) => Promise<unknown>) => {
    const client = new QueryClient();
    client.setQueryData(communityQuery.queryKey, VIEW);
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const choose = (voteId: string, itemId: string, choiceId: string) =>
      new MutationObserver(
        client,
        chooseMutation(client, ({ voteId }) => send(voteId)),
      )
        .mutate({ voteId, itemId, choiceId })
        .catch(() => undefined);
    const mine = (voteId: string) =>
      client
        .getQueryData<CommunityView>(communityQuery.queryKey)
        ?.votes.find(({ id }) => id === voteId)?.mine;
    return { client, invalidate, choose, mine };
  };

  it("puts back what was shown when the choice isn't saved, even if the page can't be read again", async () => {
    const { choose, mine } = setUp(() => Promise.reject(new TypeError("Failed to fetch")));
    await choose("v1", "rate", "one");
    expect(mine("v1")).toEqual({ other: "x" });
  });

  it("reads the page again only once every choice in flight has settled", async () => {
    let finishFirst = () => {};
    let finishSecond = () => {};
    const { choose, invalidate, mine } = setUp(
      (voteId) =>
        new Promise<void>((resolve) => {
          if (voteId === "v1") finishFirst = resolve;
          else finishSecond = resolve;
        }),
    );
    const first = choose("v1", "rate", "one");
    const second = choose("v2", "x", "y");
    await vi.waitFor(() => expect(mine("v2")).toEqual({ x: "y" }));
    finishFirst();
    await first;
    expect(invalidate).not.toHaveBeenCalled();
    finishSecond();
    await second;
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
