import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { textPieces } from "./post-text.ts";

// Property tests (ADR 118). What someone writes is split into text, hashtags and mentions for
// showing it. Whatever they write, the pieces have to put it back together exactly, or a post
// would show something other than what was said.

/**
 * Text built from words, hashtags, mentions and the punctuation around them, such as "@ana." at the
 * end of a sentence, mixed with any other characters.
 */
const writing = fc
  .array(
    fc.oneof(
      fc.constantFrom("#", "@", ".", "..", "-", "_", " ", "\n", "a", "B", "1", "é", "ß", "字"),
      fc
        .tuple(
          fc.constantFrom("#", "@"),
          fc.stringMatching(/^[A-Za-z0-9_é字][A-Za-z0-9_.é-]{0,6}$/),
          fc.constantFrom("", ".", "-", ".-", ", "),
        )
        .map((parts) => parts.join("")),
      fc.string({ minLength: 1, maxLength: 1, unit: "grapheme" }),
    ),
    { maxLength: 12 },
  )
  .map((parts) => parts.join(""));

const flags = fc.record({ hashtags: fc.boolean(), mentions: fc.boolean() });

describe("textPieces", () => {
  it("puts the text back together exactly", () => {
    fc.assert(
      fc.property(writing, flags, (text, on) => {
        expect(
          textPieces(text, on)
            .map((piece) => piece.text)
            .join(""),
        ).toBe(text);
      }),
    );
  });

  it("makes no empty pieces", () => {
    fc.assert(
      fc.property(writing, flags, (text, on) => {
        for (const piece of textPieces(text, on)) {
          expect(piece.text).not.toBe("");
        }
      }),
    );
  });

  it("finds hashtags and mentions only where the site has them, each as written", () => {
    fc.assert(
      fc.property(writing, flags, (text, on) => {
        for (const piece of textPieces(text, on)) {
          if (piece.type === "tag") {
            expect(on.hashtags).toBe(true);
            expect(piece.tag).toBe(piece.text.slice(1).toLowerCase());
          }
          if (piece.type === "mention") {
            expect(on.mentions).toBe(true);
            expect(piece.text).toBe(`@${piece.username}`);
            expect(piece.username).not.toMatch(/[.-]$/);
          }
        }
      }),
    );
  });
});
