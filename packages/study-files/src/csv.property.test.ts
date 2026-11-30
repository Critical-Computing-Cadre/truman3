import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv.ts";

// Property tests (ADR 118). Researchers write a study's CSVs by hand or in a spreadsheet, so the
// reader meets every kind of text. It has to answer in words, not crash, and it has to read back
// what a spreadsheet writes.

const spec = { required: ["name"], optional: ["text", "seconds"] } as const;

/** A cell as a spreadsheet writes it: quoted when it has a comma, a quote or a line break. */
function quoted(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

const cellText = fc.string({
  unit: fc.oneof(
    fc.constantFrom(",", '"', "\n", "\r\n", " ", "a", "é", "=", "字"),
    fc.string({ minLength: 1, maxLength: 1, unit: "grapheme" }),
  ),
  maxLength: 12,
});

describe("parseCsv", () => {
  it("never throws, whatever the file holds", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (text) => {
        const { rows, issues } = parseCsv(text, "posts.csv", spec);
        if (issues.length > 0) {
          expect(rows).toEqual([]);
        }
      }),
    );
  });

  it("reads back every row a spreadsheet would write, trimmed, leaving out blank ones", () => {
    fc.assert(
      fc.property(
        fc.array(
          // A spreadsheet often writes rows with nothing in them, which aren't read.
          fc.oneof(
            fc.tuple(cellText, cellText, cellText),
            fc.constant(["", "", ""] as [string, string, string]),
            fc.constant([" ", "", "  "] as [string, string, string]),
          ),
          { maxLength: 8 },
        ),
        fc.boolean(),
        (records, windows) => {
          const end = windows ? "\r\n" : "\n";
          const text = [
            "name,text,seconds",
            ...records.map((record) => record.map(quoted).join(",")),
          ].join(end);

          const { rows, issues } = parseCsv(text, "posts.csv", spec);
          expect(issues).toEqual([]);

          const expected = records
            .map(([name, words, seconds]) => ({
              name: name.trim(),
              text: words.trim(),
              seconds: seconds.trim(),
            }))
            .filter((cells) => Object.values(cells).some((value) => value !== ""));
          expect(rows.map((row) => row.cells)).toEqual(expected);
        },
      ),
    );
  });
});
