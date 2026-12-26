import { type Document, isAlias, isMap, isNode, isScalar, isSeq, LineCounter } from "yaml";
import { readYaml } from "./yaml.ts";

/** As much of a schema problem as finding its line needs: a Zod issue has these. */
interface Problem {
  path: readonly PropertyKey[];
  /** The keys that aren't allowed, on an `unrecognized_keys` problem. */
  keys?: readonly string[];
}

/**
 * The line of a YAML file a schema problem is about: the deepest part of the file its path reaches,
 * so something that's missing is on the line of what it's missing from. A key that isn't allowed is
 * on its own line. Null when the file is empty.
 */
export function yamlProblemLine(
  doc: Document,
  lineCounter: LineCounter,
  { path, keys }: Problem,
): number | null {
  const startOf = (node: unknown) => (isNode(node) ? (node.range?.[0] ?? null) : null);
  let node: unknown = doc.contents;
  let start = startOf(node);
  for (const part of keys?.[0] === undefined ? path : [...path, keys[0]]) {
    if (isAlias(node)) node = node.resolve(doc);
    if (isMap(node)) {
      const pair = node.items.find(
        ({ key }) => String(isScalar(key) ? key.value : key) === String(part),
      );
      if (!pair) break;
      // The key's line, since a value can start on the next one.
      start = startOf(pair.key) ?? start;
      node = pair.value;
    } else if (isSeq(node) && typeof part === "number") {
      const item = node.items[part];
      if (item === undefined) break;
      start = startOf(item) ?? start;
      node = item;
    } else {
      break;
    }
  }
  return start === null ? null : lineCounter.linePos(start).line;
}

/** Finds the lines of schema problems in a YAML file that's already been read without an error. */
export function yamlLines(file: string): (problem: Problem) => number | undefined {
  const lineCounter = new LineCounter();
  const doc = readYaml(file, { lineCounter });
  return (problem) => yamlProblemLine(doc, lineCounter, problem) ?? undefined;
}
