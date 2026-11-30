import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { armProbability, blockedArm, pickUniformArm, type WeightedArm } from "./assignment.ts";
import { createRandom, pickFrom, shuffled } from "./random.ts";

// Property tests (ADR 118): fast-check tries many made-up inputs, and shrinks any that fails to
// the smallest it can find. These say what has to hold for every study's conditions, not just the
// ones in the examples.

/** Conditions as a study file allows them: whole weights, at least one above 0, distinct keys. */
const arms = fc
  .uniqueArray(
    fc.record({ key: fc.string({ minLength: 1, maxLength: 8 }), weight: fc.nat({ max: 6 }) }),
    { minLength: 1, maxLength: 6, selector: (arm) => arm.key },
  )
  .filter((list) => list.some((arm) => arm.weight > 0));

const total = (list: readonly WeightedArm[]) => list.reduce((sum, arm) => sum + arm.weight, 0);

/** Any number from 0 up to, but not including, 1, as `createRandom` gives. */
const unit = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true });

describe("createRandom", () => {
  it("only gives numbers from 0 up to 1, and the same ones for the same seed", () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const first = createRandom(seed);
        const second = createRandom(seed);
        for (let i = 0; i < 50; i++) {
          const value = first();
          expect(value).toBeGreaterThanOrEqual(0);
          expect(value).toBeLessThan(1);
          expect(second()).toBe(value);
        }
      }),
    );
  });
});

describe("shuffled", () => {
  it("returns the same items in some order, and leaves the list alone", () => {
    fc.assert(
      fc.property(fc.array(fc.integer()), fc.integer(), (values, seed) => {
        const before = [...values];
        const result = shuffled(values, createRandom(seed));
        expect(values).toEqual(before);
        expect([...result].sort((a, b) => a - b)).toEqual([...values].sort((a, b) => a - b));
      }),
    );
  });

  it("can leave any item where it was, as a fair shuffle must", () => {
    // A shuffle that always moves every item (Sattolo's, one character away from Fisher-Yates)
    // still returns every item, but it can never leave a participant's condition first.
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer(), { minLength: 2, maxLength: 6 }), (values) => {
        for (const index of values.keys()) {
          const stays = Array.from({ length: 300 }, (_, seed) =>
            shuffled(values, createRandom(seed)),
          ).some((result) => result[index] === values[index]);
          expect(stays).toBe(true);
        }
      }),
      { numRuns: 20 },
    );
  });
});

describe("pickFrom", () => {
  it("picks one of the list's items", () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 1 }), unit, (values, value) => {
        expect(values).toContain(pickFrom(values, () => value));
      }),
    );
  });
});

describe("pickUniformArm", () => {
  /** Conditions, and a random number that's often exactly where one condition ends. */
  const armsAndValue = arms.chain((list) =>
    fc.record({
      list: fc.constant(list),
      value: fc.oneof(
        unit,
        fc.nat({ max: total(list) - 1 }).map((weight) => weight / total(list)),
      ),
    }),
  );

  it("always picks a condition, and never one weighted 0", () => {
    fc.assert(
      fc.property(armsAndValue, ({ list, value }) => {
        const key = pickUniformArm(list, value);
        expect(list.find((arm) => arm.key === key)?.weight).toBeGreaterThan(0);
      }),
    );
  });
});

describe("armProbability", () => {
  it("gives chances that add up to 1", () => {
    fc.assert(
      fc.property(arms, (list) => {
        const sum = list.reduce((all, arm) => all + armProbability(list, arm.key), 0);
        expect(sum).toBeCloseTo(1, 10);
      }),
    );
  });
});

describe("blockedArm", () => {
  /** Conditions, and a block size that divides evenly by their total weight. */
  const blocked = arms.chain((list) =>
    fc.record({
      list: fc.constant(list),
      blockSize: fc.integer({ min: 1, max: 4 }).map((copies) => copies * total(list)),
      seed: fc.integer(),
      block: fc.nat({ max: 1000 }),
    }),
  );

  it("fills each block with every condition in proportion to its weight", () => {
    fc.assert(
      fc.property(blocked, ({ list, blockSize, seed, block }) => {
        const seen = new Map<string, number>();
        for (let i = 0; i < blockSize; i++) {
          const result = blockedArm(list, blockSize, seed, block * blockSize + i);
          expect(result).toMatchObject({ block, positionInBlock: i });
          seen.set(result.arm, (seen.get(result.arm) ?? 0) + 1);
        }
        const copies = blockSize / total(list);
        for (const arm of list) {
          expect(seen.get(arm.key) ?? 0).toBe(arm.weight * copies);
        }
      }),
    );
  });

  it("gives the same condition for the same seed and place, so nothing needs storing", () => {
    fc.assert(
      fc.property(blocked, fc.nat({ max: 100 }), ({ list, blockSize, seed }, position) => {
        expect(blockedArm(list, blockSize, seed, position)).toEqual(
          blockedArm(list, blockSize, seed, position),
        );
      }),
    );
  });
});
