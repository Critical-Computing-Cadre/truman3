/** How an upload to a draft says what it added. */

/** What each kind of item is called, one and many, in the order the builder lists them. */
const KIND_NAMES: [string, string, string][] = [
  ["actor", "person", "people"],
  ["space", "community", "communities"],
  ["post", "post", "posts"],
  ["comment", "comment", "comments"],
  ["reaction", "response", "responses"],
  ["story", "story", "stories"],
  ["contextNote", "context note", "context notes"],
  ["removal", "removal", "removals"],
  ["label", "label", "labels"],
  ["flagAnswer", "answer to flags", "answers to flags"],
  ["reportAnswer", "answer to reports", "answers to reports"],
  ["ban", "ban", "bans"],
  ["autoRule", "rule", "rules"],
  ["appealAnswer", "answer to appeals", "answers to appeals"],
  ["watched", "watched item", "watched items"],
];

/** "2 people, 1 post, and 3 comments", for what was added. */
export function describeAdded(added: Record<string, number>) {
  const parts = KIND_NAMES.flatMap(([kind, one, many]) => {
    const n = added[kind] ?? 0;
    return n > 0 ? [`${n} ${n === 1 ? one : many}`] : [];
  });
  if (parts.length === 0) {
    return "nothing";
  }
  return parts.length === 1
    ? (parts[0] as string)
    : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}
