import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { safeText } from "./cells.ts";

// Property tests (ADR 118). Participants write the cells of an export, and a spreadsheet runs a
// cell that starts with = (or + - @, a tab or a return) as a formula. Whatever they write, the cell
// mustn't start like that, and a researcher must still be able to get back what was written.

/** Text that often starts with the characters a spreadsheet treats as a formula. */
const cell = fc.oneof(
  fc.string(),
  fc
    .tuple(fc.constantFrom("=", "+", "-", "@", "\t", "\r", "'"), fc.string())
    .map(([first, rest]) => first + rest),
);

describe("safeText", () => {
  it("never starts a cell the way a formula starts", () => {
    fc.assert(
      fc.property(cell, (text) => {
        expect(safeText(text)).not.toMatch(/^[=+\-@\t\r]/);
      }),
    );
  });

  it("changes nothing but an apostrophe added at the start", () => {
    fc.assert(
      fc.property(cell, (text) => {
        const safe = safeText(text);
        expect(safe === text || safe === `'${text}`).toBe(true);
      }),
    );
  });
});
