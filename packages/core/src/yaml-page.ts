import { LineCounter, parseDocument } from "yaml";
import type { z } from "zod";

/**
 * Reads a site page's YAML file with its schema, or says what's wrong with it and on which line:
 * the line of a YAML error, or of the deepest part of the file a schema problem's path reaches.
 * `what` ends "This isn't a … page." when the schema gives no problem to report.
 */
export function readYamlPage<T>(
  file: string,
  schema: z.ZodType<T>,
  what: string,
): { page: T } | { error: string } {
  const lineCounter = new LineCounter();
  const doc = parseDocument(file, { lineCounter, prettyErrors: false });
  const yamlError = doc.errors[0];
  if (yamlError) {
    const { line } = lineCounter.linePos(yamlError.pos[0]);
    return { error: `Line ${line}: ${yamlError.message}` };
  }
  const result = schema.safeParse(doc.toJS() ?? {});
  if (result.success) return { page: result.data };

  const issue = result.error.issues[0];
  if (!issue) return { error: `This isn't a ${what}.` };
  // The line of the deepest part of the path the file has.
  const path = issue.path.map((part) => (typeof part === "symbol" ? String(part) : part));
  let line: number | null = null;
  for (let depth = path.length; depth >= 0 && line === null; depth -= 1) {
    const node = doc.getIn(path.slice(0, depth), true);
    if (node && typeof node === "object" && "range" in node && Array.isArray(node.range)) {
      line = lineCounter.linePos(node.range[0]).line;
    }
  }
  const where = path.length > 0 ? ` (${path.join(".")})` : "";
  return { error: `${line === null ? "" : `Line ${line}`}${where}: ${issue.message}`.trim() };
}
