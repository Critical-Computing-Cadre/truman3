import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { atWorldTime, worldClock } from "./world-clock.ts";

const real = new Date("2027-01-01T00:00:00Z");
const clock = worldClock(() => real);

describe("a clock that answers for the world a request is for", () => {
  it("is the real one when no world's time has been set", () => {
    expect(clock()).toEqual(real);
  });

  it("is the world's time inside a request for a simulated world, and the real one after", async () => {
    const time = new Date("2030-06-01T12:00:00Z");
    expect(await atWorldTime(time, async () => clock())).toEqual(time);
    expect(clock()).toEqual(real);
  });

  it("keeps two requests under way at once apart", async () => {
    const a = new Date("2030-01-01T00:00:00Z");
    const b = new Date("2040-01-01T00:00:00Z");
    const seen = await Promise.all([
      atWorldTime(a, async () => {
        const first = clock();
        await sleep(20);
        return [first, clock()];
      }),
      atWorldTime(b, async () => {
        await sleep(5);
        const first = clock();
        await sleep(5);
        return [first, clock()];
      }),
    ]);
    expect(seen).toEqual([
      [a, a],
      [b, b],
    ]);
    expect(clock()).toEqual(real);
  });

  it("follows what a request starts, such as a call made inside the server", async () => {
    const time = new Date("2030-06-01T12:00:00Z");
    const inner = async () => {
      await sleep(1);
      return clock();
    };
    expect(await atWorldTime(time, () => inner())).toEqual(time);
  });
});
