import { createRandom, MAX_STUDY_DAYS, type StudySettings } from "@truman3/core";
import { describe, expect, it } from "vitest";
import { visitTimes } from "./simulate.ts";

const DAY_MS = 24 * 60 * 60_000;
const lasting = (days: number) => ({ length: { days } }) as StudySettings;

describe("when a simulated participant looks", () => {
  it("is from when they start until the study ends", () => {
    const times = visitTimes(lasting(3), createRandom(1));
    expect(times[0]).toBe(0);
    expect(Math.max(...times)).toBeGreaterThan(DAY_MS);
    expect(Math.max(...times)).toBeLessThan(3 * DAY_MS);
  });

  it("is never past the longest a study can be, for a version saved before there was a limit", () => {
    // Long enough to show, and not so long that a loop with no limit would hang the tests.
    const times = visitTimes(lasting(20_000), createRandom(1));
    expect(times).toEqual(visitTimes(lasting(MAX_STUDY_DAYS), createRandom(1)));
  });
});
