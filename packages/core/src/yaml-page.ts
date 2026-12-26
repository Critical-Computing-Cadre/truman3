import { LineCounter } from "yaml";
import type { z } from "zod";
import { readYaml } from "./yaml.ts";
import { yamlProblemLine } from "./yaml-lines.ts";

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
  const doc = readYaml(file, { lineCounter, prettyErrors: false });
  const yamlError = doc.errors[0];
  if (yamlError) {
    const { line } = lineCounter.linePos(yamlError.pos[0]);
    return { error: `Line ${line}: ${yamlError.message}` };
  }
  const result = schema.safeParse(doc.toJS() ?? {});
  if (result.success) return { page: result.data };

  const issue = result.error.issues[0];
  if (!issue) return { error: `This isn't a ${what}.` };
  const path = issue.path.map((part) => (typeof part === "symbol" ? String(part) : part));
  const line = yamlProblemLine(doc, lineCounter, issue);
  const where = path.length > 0 ? ` (${path.join(".")})` : "";
  return { error: `${line === null ? "" : `Line ${line}`}${where}: ${issue.message}`.trim() };
}
