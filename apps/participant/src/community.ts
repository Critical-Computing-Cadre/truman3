import { ApiError, type CommunityView } from "./api.ts";

/**
 * What the Community page (ADR 122) works out on its own: a choice shown as soon as it's made, and
 * what to say when the page can't load.
 */

/** The page as it'll be once this choice is saved, so the choice shows at once. */
export function withChoice(
  view: CommunityView,
  voteId: string,
  itemId: string,
  choiceId: string,
): CommunityView {
  return {
    ...view,
    votes: view.votes.map((vote) =>
      vote.id === voteId ? { ...vote, mine: { ...vote.mine, [itemId]: choiceId } } : vote,
    ),
  };
}

/** "No such page" only when the site says so. Anything else may pass, so it says to try again. */
export function communityProblem(error: unknown): string {
  return error instanceof ApiError && error.status === 404
    ? "This site has no such page."
    : "The page didn't load. Check your connection and try again.";
}
