import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit.ts";

/** Rate limits counted in the database, so every copy of the API shares them (ADR 123). */

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(async () => {
  await database.close();
});

const MINUTE = 60_000;
const START = Date.UTC(2026, 11, 3, 12, 0, 0);

describe("a rate limit", () => {
  it("allows up to its most in a window, for each key apart", async () => {
    const allow = createRateLimiter(database.db, { name: "a", max: 2, windowMs: MINUTE });
    expect(await allow("1.2.3.4", new Date(START))).toBe(true);
    expect(await allow("1.2.3.4", new Date(START + 1_000))).toBe(true);
    expect(await allow("1.2.3.4", new Date(START + 2_000))).toBe(false);
    expect(await allow("5.6.7.8", new Date(START + 3_000))).toBe(true);
  });

  it("is shared by every copy of the API", async () => {
    const one = createRateLimiter(database.db, { name: "b", max: 2, windowMs: MINUTE });
    const other = createRateLimiter(database.db, { name: "b", max: 2, windowMs: MINUTE });
    expect(await one("1.2.3.4", new Date(START))).toBe(true);
    expect(await other("1.2.3.4", new Date(START + 1_000))).toBe(true);
    expect(await one("1.2.3.4", new Date(START + 2_000))).toBe(false);
    expect(await other("1.2.3.4", new Date(START + 3_000))).toBe(false);
  });

  it("keeps each limit's counts apart", async () => {
    const entry = createRateLimiter(database.db, { name: "c", max: 1, windowMs: MINUTE });
    const login = createRateLimiter(database.db, { name: "d", max: 1, windowMs: MINUTE });
    expect(await entry("1.2.3.4", new Date(START))).toBe(true);
    expect(await login("1.2.3.4", new Date(START))).toBe(true);
  });

  it("starts over in the next window", async () => {
    const allow = createRateLimiter(database.db, { name: "e", max: 1, windowMs: MINUTE });
    expect(await allow("1.2.3.4", new Date(START))).toBe(true);
    expect(await allow("1.2.3.4", new Date(START + 59_000))).toBe(false);
    expect(await allow("1.2.3.4", new Date(START + MINUTE))).toBe(true);
  });

  it("counts each request once when many arrive at the same moment", async () => {
    const allow = createRateLimiter(database.db, { name: "f", max: 5, windowMs: MINUTE });
    const answers = await Promise.all(
      Array.from({ length: 12 }, () => allow("1.2.3.4", new Date(START))),
    );
    expect(answers.filter(Boolean)).toHaveLength(5);
  });

  it("never writes the address or email, only a hash of it", async () => {
    const allow = createRateLimiter(database.db, { name: "g", max: 5, windowMs: MINUTE });
    await allow("9.9.9.9:someone@example.org", new Date(START));
    const rows = await database.db.select().from(schema.rateLimits);
    expect(JSON.stringify(rows)).not.toContain("9.9.9.9");
    expect(JSON.stringify(rows)).not.toContain("someone@example.org");
  });

  it("deletes counts once their window is an hour old", async () => {
    const allow = createRateLimiter(database.db, { name: "h", max: 5, windowMs: MINUTE });
    await allow("1.2.3.4", new Date(START));
    await allow("5.6.7.8", new Date(START + 2 * 60 * MINUTE));
    const left = (await database.db.select().from(schema.rateLimits)).filter(
      ({ windowStart }) => windowStart.getTime() <= START,
    );
    expect(left).toEqual([]);
  });

  it("still answers when deleting old counts fails, since the request was counted", async () => {
    const failing = new Proxy(database.db, {
      get: (target, property, receiver) =>
        property === "delete"
          ? () => {
              throw new Error("the database is slow");
            }
          : Reflect.get(target, property, receiver),
    });
    const allow = createRateLimiter(failing, { name: "i", max: 1, windowMs: MINUTE });
    expect(await allow("1.2.3.4", new Date(START))).toBe(true);
    expect(await allow("1.2.3.4", new Date(START + 1_000))).toBe(false);
  });
});
