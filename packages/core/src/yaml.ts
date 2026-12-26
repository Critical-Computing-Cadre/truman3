import {
  type Document,
  isScalar,
  LineCounter,
  type ParsedNode,
  parseDocument,
  visit,
  YAMLParseError,
} from "yaml";

/** The most a YAML file can hold, in characters. The longest in our example studies has 5,000. */
export const MAX_YAML_LENGTH = 200_000;

/**
 * Reads a YAML file, with anything wrong with it in the document's `errors`. Everything that reads
 * a study's YAML goes through here, so that no file a researcher saves or uploads can hold up the
 * server (ADR 136). The library compares each key in a map with every other to find one that's
 * there twice, which takes many seconds for a long map, so this looks for those itself.
 */
export function readYaml(
  text: string,
  { lineCounter = new LineCounter(), prettyErrors = true } = {},
): Document.Parsed<ParsedNode> {
  const long = text.length > MAX_YAML_LENGTH;
  const doc = parseDocument(long ? "" : text, { lineCounter, prettyErrors, uniqueKeys: false });
  if (long) {
    const most = MAX_YAML_LENGTH.toLocaleString("en");
    doc.errors.push(
      new YAMLParseError([0, 0], "UNEXPECTED_TOKEN", `It's longer than ${most} characters.`),
    );
    return doc;
  }
  visit(doc, {
    Map(_, map) {
      const seen = new Set<unknown>();
      for (const { key } of map.items) {
        if (!isScalar(key)) {
          continue;
        }
        if (seen.has(key.value)) {
          const at = key.range?.[0] ?? 0;
          const { line, col } = lineCounter.linePos(at);
          const where = prettyErrors ? ` at line ${line}, column ${col}` : "";
          doc.errors.push(
            new YAMLParseError([at, at + 1], "DUPLICATE_KEY", `Map keys must be unique${where}`),
          );
          return visit.BREAK;
        }
        seen.add(key.value);
      }
    },
  });
  return doc;
}

/** What a YAML file holds. It throws what's wrong, if anything is. */
export function parseYaml(text: string): unknown {
  const doc = readYaml(text);
  if (doc.errors[0]) {
    throw doc.errors[0];
  }
  return doc.toJS();
}
