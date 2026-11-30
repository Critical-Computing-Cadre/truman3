import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatStreamTime, moderateLines, parseStreamTime, viewersAt } from "./streams.ts";

// Property tests (ADR 118) for a live stream's arithmetic (ADR 112 to 114).

/** A moment in a stream, up to ten hours in. */
const moment = fc.double({ min: 0, max: 36_000, noNaN: true });

describe("formatStreamTime and parseStreamTime", () => {
  it("read back what they write, to a tenth of a second", () => {
    fc.assert(
      fc.property(moment, (seconds) => {
        expect(parseStreamTime(formatStreamTime(seconds))).toBeCloseTo(
          Math.round(seconds * 10) / 10,
          9,
        );
      }),
    );
  });

  it("write seconds under 60 after the colon", () => {
    fc.assert(
      fc.property(moment, (seconds) => {
        expect(formatStreamTime(seconds)).toMatch(/^\d+:[0-5]\d(\.[1-9])?$/);
      }),
    );
  });

  it("never take text they don't understand as a time", () => {
    fc.assert(
      fc.property(fc.string(), (text) => {
        const seconds = parseStreamTime(text);
        if (seconds !== null) {
          expect(Number.isFinite(seconds)).toBe(true);
          expect(seconds).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });
});

describe("viewersAt", () => {
  it("stays a whole number within 2% of the line between its two numbers", () => {
    fc.assert(
      fc.property(
        fc.nat({ max: 1_000_000 }),
        fc.option(fc.nat({ max: 1_000_000 }), { nil: undefined }),
        fc.integer(),
        fc.double({ min: -3600, max: 36_000, noNaN: true }),
        fc.double({ min: 0, max: 36_000, noNaN: true }),
        (viewersFrom, viewersTo, seed, secondsIn, seconds) => {
          const count = viewersAt({ viewersFrom, viewersTo }, seed, secondsIn, seconds);
          const low = Math.min(viewersFrom, viewersTo ?? viewersFrom);
          const high = Math.max(viewersFrom, viewersTo ?? viewersFrom);
          expect(Number.isInteger(count)).toBe(true);
          expect(count).toBeGreaterThanOrEqual(Math.floor(low * 0.98));
          expect(count).toBeLessThanOrEqual(Math.ceil(high * 1.02));
        },
      ),
    );
  });
});

describe("moderateLines", () => {
  const people = fc.constantFrom("ana", "bo", "cy");
  const lines = fc.uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 4 }),
      at: fc.nat({ max: 600 }),
      text: fc.string({ maxLength: 10 }),
      removed: fc.option(fc.boolean(), { nil: undefined }),
      removedAt: fc.option(fc.nat({ max: 600 }), { nil: undefined }),
      author: fc.record({ username: people }),
    }),
    { selector: (line) => line.id, maxLength: 20 },
  );
  /** Lines, and moderation whose removed IDs are often those of the lines. */
  const linesAndModeration = lines.chain((all) =>
    fc.record({
      all: fc.constant(all),
      rules: moderation(all.map((line) => line.id)),
      secondsIn: fc.nat({ max: 900 }),
    }),
  );
  const moderation = (ids: string[]) =>
    fc.record({
      removed: fc.array(
        ids.length > 0
          ? fc.oneof(fc.constantFrom(...ids), fc.string({ minLength: 1, maxLength: 4 }))
          : fc.string({ minLength: 1, maxLength: 4 }),
        { maxLength: 5 },
      ),
      timeouts: fc.array(
        fc
          .record({ username: people, from: fc.nat({ max: 600 }), length: fc.nat({ max: 300 }) })
          .map(({ username, from, length }) => ({ username, from, until: from + length })),
        { maxLength: 3 },
      ),
    });

  it("only drops or empties lines, keeping the rest in order and as they were", () => {
    fc.assert(
      fc.property(linesAndModeration, ({ all, rules, secondsIn }) => {
        const result = moderateLines(all, rules, secondsIn);
        const order = all.map((line) => line.id);
        const kept = result.map((line) => order.indexOf(line.id));
        expect(kept).toEqual([...kept].sort((a, b) => a - b));
        for (const line of result) {
          const before = all.find((each) => each.id === line.id);
          if (line.removed) {
            expect(line.text).toBe("");
          } else {
            expect(line).toEqual(before);
          }
        }
      }),
    );
  });

  it("never shows the words of a line a moderator removed", () => {
    fc.assert(
      fc.property(linesAndModeration, ({ all, rules, secondsIn }) => {
        for (const line of moderateLines(all, rules, secondsIn)) {
          if (rules.removed.includes(line.id)) {
            expect(line).toMatchObject({ text: "", removed: true });
          }
        }
      }),
    );
  });
});
