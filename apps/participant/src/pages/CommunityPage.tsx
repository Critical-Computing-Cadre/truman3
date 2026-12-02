import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CommunityVotes, MotionButton } from "@truman3/ui";
import { type CommunityView, communityQuery, post } from "../api.ts";
import { communityProblem, withChoice } from "../community.ts";

/**
 * The page for a world's votes and residents, named by the study (ADR 122). It lists the votes and
 * motions this person may take part in, with their own choices, and each vote's counts once it has
 * closed. Choosing saves at once, and can be changed until the vote closes.
 */
export function CommunityPage() {
  const client = useQueryClient();
  const community = useQuery({ ...communityQuery, refetchInterval: 30_000 });
  const choose = useMutation({
    mutationFn: ({
      voteId,
      itemId,
      choiceId,
    }: {
      voteId: string;
      itemId: string;
      choiceId: string;
    }) => post(`/votes/${voteId}/choose`, { itemId, choiceId }),
    // The choice shows at once; the refetch after it puts back what the site has if it was refused.
    onMutate: async ({ voteId, itemId, choiceId }) => {
      await client.cancelQueries({ queryKey: communityQuery.queryKey });
      client.setQueryData<CommunityView>(communityQuery.queryKey, (view) =>
        view ? withChoice(view, voteId, itemId, choiceId) : view,
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: communityQuery.queryKey }),
  });
  const raise = useMutation({
    mutationFn: (motionId: string) => post(`/motions/${motionId}/raise`),
  });
  const data = community.data;
  if (community.isError) {
    return (
      <p role="alert" className="mx-auto max-w-xl p-6 text-center text-stone-500">
        {communityProblem(community.error)}
      </p>
    );
  }
  return (
    <div className="mx-auto max-w-xl space-y-6 p-3 sm:p-0" data-testid="community">
      <h1 className="text-xl font-semibold text-stone-900">{data?.name ?? ""}</h1>
      <section aria-label="Votes" className="space-y-3">
        <CommunityVotes
          votes={data?.votes ?? []}
          loading={community.isPending}
          onChoose={(voteId, itemId, choiceId) => choose.mutate({ voteId, itemId, choiceId })}
        />
        {choose.isError && (
          <p role="alert" className="text-sm text-rose-700">
            That choice wasn't saved. The vote may have closed.
          </p>
        )}
      </section>
      {data && data.motions.length > 0 && (
        <section aria-label="Motions" className="space-y-2">
          <h2 className="text-base font-semibold text-stone-900">Motions</h2>
          <div className="flex flex-wrap gap-2">
            {data.motions.map((motion) => (
              <MotionButton
                key={motion.id}
                motion={motion}
                onRaise={(id) => raise.mutateAsync(id)}
              />
            ))}
          </div>
        </section>
      )}
      {data && data.residents.length > 0 && (
        <section aria-label="Residents" className="space-y-2">
          <h2 className="text-base font-semibold text-stone-900">Residents</h2>
          <ul className="space-y-1 text-sm">
            {data.residents.map((resident) => (
              <li key={resident.username}>
                <Link
                  to="/u/$username"
                  params={{ username: resident.username }}
                  className="font-medium text-accent underline-offset-2 hover:underline"
                >
                  {resident.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
