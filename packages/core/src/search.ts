/** The longest search anyone can type or the API accepts. */
export const MAX_SEARCH_LENGTH = 100;

/**
 * The words in a search, lowercased with accents taken off, so "Café" finds "cafe". Anything that
 * isn't a letter or a digit splits words.
 */
export function searchWords(query: string): string[] {
  return fold(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/**
 * Whether a piece of text matches a search: every word searched for starts some word in the text,
 * in any order. "sale" finds "Sales up" but not "Wholesale". An empty search matches nothing.
 */
export function matchesSearch(text: string, query: string): boolean {
  const wanted = searchWords(query);
  if (wanted.length === 0) return false;
  const have = searchWords(text);
  return wanted.every((word) => have.some((candidate) => candidate.startsWith(word)));
}

function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
}
