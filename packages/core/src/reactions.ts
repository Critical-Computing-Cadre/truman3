import type { StudySettings } from "./study/definition.ts";

/**
 * Whether everyone's reactions in a world count for everyone (ADR 119): only in a shared world,
 * and only when the study doesn't say each person's own.
 */
export function countsEveryone(
  worldMode: "solo" | "shared",
  feed: Pick<StudySettings["feed"], "reactions">,
): boolean {
  return worldMode === "shared" && feed.reactions !== "own";
}

/**
 * Whether a comment is folded for its score: the study sets a line, the comment's ups minus downs
 * is below it, and nothing else already covers it (a removal or a label), so one comment never
 * shows two covers.
 */
export function isFolded(
  comment: { ups: number; downs: number; removed?: unknown; labels?: readonly unknown[] },
  foldBelow: number | undefined,
): boolean {
  if (foldBelow === undefined) return false;
  if (comment.removed !== undefined && comment.removed !== null) return false;
  if (comment.labels !== undefined && comment.labels.length > 0) return false;
  return comment.ups - comment.downs < foldBelow;
}
