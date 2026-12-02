import type { QueryClient } from "@tanstack/react-query";
import { ApiError, type CommunityView, communityQuery } from "./api.ts";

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

export interface Choice {
  voteId: string;
  itemId: string;
  choiceId: string;
}

const CHOOSING = ["community", "choose"];

/**
 * How a choice is saved. It shows at once. If it isn't saved, the page goes back to what it showed,
 * which holds even when the page can't be read again, as when the connection is down. The page is
 * read again only once no other choice is still on its way, so a reply to an earlier read can't
 * hide a later choice.
 */
export function chooseMutation(client: QueryClient, send: (choice: Choice) => Promise<unknown>) {
  return {
    mutationKey: CHOOSING,
    mutationFn: send,
    onMutate: async ({ voteId, itemId, choiceId }: Choice) => {
      await client.cancelQueries({ queryKey: communityQuery.queryKey });
      const before = client.getQueryData<CommunityView>(communityQuery.queryKey);
      client.setQueryData<CommunityView>(communityQuery.queryKey, (view) =>
        view ? withChoice(view, voteId, itemId, choiceId) : view,
      );
      return { before };
    },
    onError: (
      _error: unknown,
      { voteId, itemId }: Choice,
      saved: { before: CommunityView | undefined } | undefined,
    ) => {
      const was = saved?.before?.votes.find(({ id }) => id === voteId)?.mine[itemId];
      // Only this item goes back, so another choice made since stays shown.
      client.setQueryData<CommunityView>(communityQuery.queryKey, (view) =>
        view
          ? {
              ...view,
              votes: view.votes.map((vote) => {
                if (vote.id !== voteId) {
                  return vote;
                }
                const { [itemId]: _dropped, ...rest } = vote.mine;
                return { ...vote, mine: was === undefined ? rest : { ...rest, [itemId]: was } };
              }),
            }
          : view,
      );
    },
    onSettled: async () => {
      // This choice still counts as on its way while it settles.
      if (client.isMutating({ mutationKey: CHOOSING }) <= 1) {
        await client.invalidateQueries({ queryKey: communityQuery.queryKey });
      }
    },
  };
}
