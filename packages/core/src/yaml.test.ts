import { describe, expect, it } from "vitest";
import { LineCounter } from "yaml";
import { MAX_YAML_LENGTH, parseYaml, readYaml } from "./yaml.ts";

describe("reading a study's YAML", () => {
  it("gives what it holds, or says what's wrong and where", () => {
    expect(parseYaml("beats:\n  - id: a # why\n")).toEqual({ beats: [{ id: "a" }] });
    expect(parseYaml("")).toBeNull();
    expect(() => parseYaml("beats: [")).toThrow(/line 1/);
  });

  it("refuses a key that's there twice, at any depth, on its line", () => {
    expect(() => parseYaml("a: 1\nb:\n  - c: 1\n    d: 2\n    c: 3\n")).toThrow(
      "Map keys must be unique at line 5, column 5",
    );
    // The same key in two places is fine.
    expect(parseYaml("a: { c: 1 }\nb: { c: 1 }\n")).toEqual({ a: { c: 1 }, b: { c: 1 } });
    const lineCounter = new LineCounter();
    const [error] = readYaml("a: 1\na: 2\n", { lineCounter, prettyErrors: false }).errors;
    expect(error?.message).toBe("Map keys must be unique");
    expect(lineCounter.linePos(error?.pos[0] ?? 0).line).toBe(2);
  });

  it("takes no longer for a file of many keys than for any other", () => {
    // The YAML library alone takes over five seconds, comparing each key with every other.
    const keys = Array.from({ length: 20_000 }, (_, i) => `k${i.toString(36)}: 1`).join("\n");
    const from = performance.now();
    expect(Object.keys(parseYaml(keys) as object)).toHaveLength(20_000);
    expect(performance.now() - from).toBeLessThan(1000);
  });

  it("doesn't read one that's far longer than any study's", () => {
    const long = "- {}\n".repeat(MAX_YAML_LENGTH / 5 + 1);
    expect(() => parseYaml(long)).toThrow("It's longer than 200,000 characters.");
  });
});
