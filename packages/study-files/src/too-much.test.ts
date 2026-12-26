import { describe, expect, it } from "vitest";
import { parseBeats } from "./beats.ts";
import { parseCsv } from "./csv.ts";
import { parsePersonas } from "./personas.ts";
import { parseScenarios } from "./scenarios.ts";

/** Files made to take far more to read than their size. Each is refused in plain words. */
describe("a file with far too much in it", () => {
  const spec = { required: ["id"], optional: ["body"] };

  it("can't have a column twice, or thousands of columns", () => {
    expect(parseCsv("id,body,id\n1,x,2\n", "posts.csv", spec)).toEqual({
      rows: [],
      issues: [
        { severity: "error", file: "posts.csv", message: `There are two columns called "id".` },
      ],
    });
    for (const header of [
      "id,".repeat(30_000),
      Array.from({ length: 30_000 }, (_, i) => i).join(),
    ]) {
      expect(parseCsv(`${header}\n${"x\n".repeat(1000)}`, "posts.csv", spec)).toEqual({
        rows: [],
        issues: [
          { severity: "error", file: "posts.csv", message: "This file has far too many columns." },
        ],
      });
    }
  });

  it("can't be a page that's too long, and a page's problems stop at a hundred", () => {
    for (const parse of [parseBeats, parseScenarios, parsePersonas]) {
      const { issues } = parse(`beats:\n${"- {}\n".repeat(100_000)}`);
      expect(issues).toHaveLength(1);
      expect(issues[0]?.message).toBe(
        "This file couldn't be read: It's longer than 200,000 characters.",
      );
    }
    expect(parseBeats(`beats:\n${"  - {}\n".repeat(5000)}`).issues).toHaveLength(100);
    expect(parseScenarios(`scenarios:\n${"  - {}\n".repeat(5000)}`).issues).toHaveLength(100);
    expect(parsePersonas(`personas:\n${"  - {}\n".repeat(5000)}`).issues).toHaveLength(100);
  });
});
