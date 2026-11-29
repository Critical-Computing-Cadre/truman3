import { describe, expect, it } from "vitest";
import { streamSchema } from "./feed.ts";
import { streamAt, viewersAt } from "./streams.ts";

const visit = new Date("2027-01-01T12:00:00Z");
const after = (seconds: number) => new Date(visit.getTime() + seconds * 1000);

describe("where a stream is", () => {
  const twelveIn = streamSchema.parse({ visit: 1, minutesIn: 12 });

  it("is as far in as the study said when they arrive, and moves with the clock", () => {
    expect(streamAt(twelveIn, 1800, visit, visit)).toEqual({
      status: "live",
      startedAt: new Date("2027-01-01T11:48:00Z"),
      secondsIn: 720,
    });
    expect(streamAt(twelveIn, 1800, visit, after(600)).secondsIn).toBe(1320);
  });

  it("is over once its length is used up, and stays over", () => {
    expect(streamAt(twelveIn, 1800, visit, after(1079)).status).toBe("live");
    expect(streamAt(twelveIn, 1800, visit, after(1080)).status).toBe("ended");
    expect(streamAt(twelveIn, 1800, visit, after(86400)).status).toBe("ended");
  });

  it("hasn't started yet when it's set to begin after they arrive", () => {
    const soon = streamSchema.parse({ visit: 1, minutesIn: -4 });
    expect(streamAt(soon, 1800, visit, visit)).toMatchObject({
      status: "upcoming",
      secondsIn: -240,
    });
    expect(streamAt(soon, 1800, visit, after(240))).toMatchObject({ status: "live", secondsIn: 0 });
  });
});

describe("how many it says are watching", () => {
  const stream = streamSchema.parse({ visit: 1, viewersFrom: 900, viewersTo: 1400 });

  it("goes from one number toward the other, with a small wobble", () => {
    const near = (found: number, wanted: number) =>
      expect(Math.abs(found - wanted)).toBeLessThanOrEqual(wanted * 0.03 + 1);
    near(viewersAt(stream, 7, 0, 1800), 900);
    near(viewersAt(stream, 7, 900, 1800), 1150);
    near(viewersAt(stream, 7, 1800, 1800), 1400);
  });

  it("is the same on every reload, and differs between worlds", () => {
    expect(viewersAt(stream, 7, 433, 1800)).toBe(viewersAt(stream, 7, 433, 1800));
    const one = Array.from({ length: 30 }, (_, n) => viewersAt(stream, 7, n * 10, 1800));
    const other = Array.from({ length: 30 }, (_, n) => viewersAt(stream, 8, n * 10, 1800));
    expect(one).not.toEqual(other);
  });

  it("holds steady without a second number, wobbles a little, and is never below zero", () => {
    const steady = streamSchema.parse({ visit: 1, viewersFrom: 300 });
    const counts = Array.from({ length: 60 }, (_, n) => viewersAt(steady, 3, n * 10, 1800));
    expect(Math.min(...counts)).toBeGreaterThan(280);
    expect(Math.max(...counts)).toBeLessThan(320);
    expect(new Set(counts).size).toBeGreaterThan(1);
    const few = streamSchema.parse({ visit: 1, viewersFrom: 0 });
    expect(Array.from({ length: 20 }, (_, n) => viewersAt(few, 3, n * 10, 600))).toEqual(
      Array(20).fill(0),
    );
  });
});
