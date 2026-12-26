import {
  BEATS_FILE,
  type BeatsFile,
  beatsFileSchema,
  parseYaml,
  type StudyIssue,
  yamlLines,
} from "@truman3/core";
import { MOST_PROBLEMS } from "./problems.ts";

/**
 * Reads beats.yaml. Problems come back as issues that name the beat, by its place in the list and
 * its id if it has one, and say what's wrong in plain language.
 */
export function parseBeats(text: string): BeatsFile & { issues: StudyIssue[] } {
  const empty = beatsFileSchema.parse({});
  const problem = (message: string, line?: number): StudyIssue => ({
    severity: "error",
    message,
    line,
    file: BEATS_FILE,
  });
  let raw: unknown;
  try {
    raw = parseYaml(text) ?? { beats: [] };
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    return { ...empty, issues: [problem(`This file couldn't be read: ${detail}`)] };
  }
  const parsed = beatsFileSchema.safeParse(raw);
  if (parsed.success) {
    return { ...parsed.data, issues: [] };
  }
  const lineOf = yamlLines(text);
  const listed = raw as { beats?: { id?: unknown }[]; decide?: { id?: unknown }[] } | null;
  return {
    ...empty,
    issues: parsed.error.issues.slice(0, MOST_PROBLEMS).map((issue) => {
      const [top, index, ...rest] = issue.path;
      if ((top === "beats" || top === "decide") && typeof index === "number") {
        const id = listed?.[top]?.[index]?.id;
        const noun = top === "beats" ? "beat" : "decision point";
        const which =
          typeof id === "string"
            ? `The ${noun} "${id}"`
            : `${noun === "beat" ? "Beat" : "Decision point"} ${index + 1}`;
        const where = rest.length > 0 ? ` (${rest.join(".")})` : "";
        return problem(`${which}${where}: ${issue.message}`, lineOf(issue));
      }
      return problem(`${issue.path.join(".") || "The file"}: ${issue.message}`, lineOf(issue));
    }),
  };
}
