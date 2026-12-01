/** What the admin app offers for whose reactions count, and for folding comments (ADR 119). */

/** The choices for `feed.reactions`, the default first. */
export const REACTION_CHOICES = [
  {
    value: "everyone",
    label: "Everyone's in the world",
    hint: "Votes, likes, poll choices and karma from every participant and resident move what everyone sees.",
  },
  {
    value: "own",
    label: "Only each person's own",
    hint: "Each person sees the study's numbers, scripted reactions, and their own, as in a world of one.",
  },
] as const;

/**
 * Whether a study has worlds with more than one member, shared (ADR 67) or made (ADR 110), which is
 * the only place whose reactions count makes a difference.
 */
export function sharesWorlds(worlds: unknown): boolean {
  return worlds !== undefined && worlds !== null;
}

/** The lowest and highest score a study can fold below, as the study file allows. */
const FOLD_LIMIT = 1000;

/** What a fold line typed in a box saves: a whole number, or nothing when it's empty. */
export function foldBelowFrom(text: string): number | undefined {
  if (text.trim() === "") {
    return undefined;
  }
  const typed = Number(text);
  if (!Number.isFinite(typed)) {
    return undefined;
  }
  return Math.max(-FOLD_LIMIT, Math.min(FOLD_LIMIT, Math.trunc(typed)));
}
