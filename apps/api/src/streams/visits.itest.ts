import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";
import { currentVisit } from "./visits.ts";

/** A participant's visits: stretches of use with no long gap between them. ADR 112. */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

describe("a visit", () => {
  it("starts at their first use, lasts while they keep coming back, and ends after a long gap", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    const start = t.now();
    const first = await currentVisit(t.db, await someone.context(), t.now());
    expect(first).toEqual({ number: 1, startedAt: start });

    t.wait(29);
    expect(await currentVisit(t.db, await someone.context(), t.now())).toEqual(first);
    t.wait(29);
    expect(await currentVisit(t.db, await someone.context(), t.now())).toEqual(first);

    t.wait(31);
    const second = await currentVisit(t.db, await someone.context(), t.now());
    expect(second).toEqual({ number: 2, startedAt: t.now() });
    t.wait(-89);
  });

  it("is one visit when two things ask at the same moment", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    const context = await someone.context();
    const both = await Promise.all([
      currentVisit(t.db, context, t.now()),
      currentVisit(t.db, context, t.now()),
    ]);
    expect(both[0]).toEqual(both[1]);
    const rows = await t.db
      .select()
      .from(schema.visits)
      .where(eq(schema.visits.actorId, context.actorId));
    expect(rows).toHaveLength(1);
  });

  it("ends after the gap a study sets", async () => {
    const { slug } = await t.study({ extra: "visitGapMinutes: 5" });
    const someone = await t.person(slug);
    expect((await currentVisit(t.db, await someone.context(), t.now())).number).toBe(1);
    t.wait(4);
    expect((await currentVisit(t.db, await someone.context(), t.now())).number).toBe(1);
    t.wait(6);
    expect((await currentVisit(t.db, await someone.context(), t.now())).number).toBe(2);
    t.wait(-10);
  });

  it("is each participant's own", async () => {
    const { slug } = await t.study();
    const one = await t.person(slug);
    await currentVisit(t.db, await one.context(), t.now());
    t.wait(40);
    const two = await t.person(slug);
    expect((await currentVisit(t.db, await two.context(), t.now())).number).toBe(1);
    expect((await currentVisit(t.db, await one.context(), t.now())).number).toBe(2);
    t.wait(-40);
  });

  it("stays open while their page keeps reporting in, as it does every few seconds", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    await currentVisit(t.db, await someone.context(), t.now());
    for (let n = 0; n < 3; n++) {
      t.wait(20);
      const reported = await someone.post("/events", {
        events: [
          {
            type: "session.heartbeat",
            payload: { activeMs: 15000, page: "/" },
            clientEventId: crypto.randomUUID(),
            occurredAt: t.now().toISOString(),
          },
        ],
      });
      expect(reported.status).toBe(200);
    }
    t.wait(20);
    expect((await currentVisit(t.db, await someone.context(), t.now())).number).toBe(1);
    t.wait(-80);
  });
});
