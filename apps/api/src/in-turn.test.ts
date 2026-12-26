import { describe, expect, it } from "vitest";
import { createTurns } from "./in-turn.ts";

describe("taking turns", () => {
  it("runs one person's work in order, and nobody waits for someone else", async () => {
    const inTurn = createTurns();
    const done: string[] = [];
    let finish = () => {};
    const slow = inTurn("ann", async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      done.push("ann 1");
    });
    const next = inTurn("ann", async () => done.push("ann 2"));
    await inTurn("cal", async () => done.push("cal"));
    expect(done).toEqual(["cal"]);
    finish();
    await Promise.all([slow, next]);
    expect(done).toEqual(["cal", "ann 1", "ann 2"]);
  });

  it("goes on after one that fails, and remembers nobody who's done", async () => {
    const inTurn = createTurns();
    const failing = inTurn("ann", async () => {
      throw new Error("no");
    });
    const next = inTurn("ann", async () => "yes");
    await expect(failing).rejects.toThrow("no");
    expect(await next).toBe("yes");
    expect(inTurn.waiting()).toBe(0);
  });
});
