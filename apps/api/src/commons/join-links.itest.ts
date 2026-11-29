import { schema } from "@truman3/db";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, cookieOf, createCommonsTest } from "./testing.ts";

/** Join links that fill made worlds, and arriving through one. ADR 110. */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

async function setUp(launch = true) {
  const lab = await t.lab();
  const grant = await lab.grant();
  const call = t.commons(grant.token);
  if (launch) {
    expect((await lab.launch()).status).toBe(200);
  }
  const world = async (overrides: Record<string, unknown> = {}, opensIn?: number) => {
    const response = await call("POST", "/worlds", t.newWorld(lab.slug, overrides, opensIn));
    expect(response.status).toBe(200);
    return ((await response.json()) as { id: string }).id;
  };
  const link = async (worldIds: string[], fill = "balanced") => {
    const response = await call("POST", "/join-links", { worldIds, fill });
    expect(response.status).toBe(200);
    const made = (await response.json()) as { id: string; url: string };
    return { ...made, code: new URL(made.url).searchParams.get("w") as string };
  };
  const people = async (worldId: string) =>
    ((await (await call("GET", `/worlds/${worldId}`)).json()) as { people: number }).people;
  return { lab, call, world, link, people };
}

const participantsIn = async (slug: string) => {
  const [row] = await t.db
    .select({ total: count() })
    .from(schema.participants)
    .innerJoin(schema.studies, eq(schema.studies.id, schema.participants.studyId))
    .where(eq(schema.studies.slug, slug));
  return row?.total ?? 0;
};

describe("a join link", () => {
  it("has the study's address and a code", async () => {
    const { lab, world, link } = await setUp();
    const made = await link([await world()]);
    expect(made.url).toMatch(new RegExp(`/join/${lab.slug}\\?w=[A-Za-z0-9_-]{16}$`));
  });

  it("fills worlds evenly", async () => {
    const { lab, world, link, people } = await setUp();
    const [a, b] = [await world(), await world()];
    const { code } = await link([a, b]);
    for (let n = 0; n < 4; n++) {
      expect((await t.enter(lab.slug, code)).status).toBe(200);
    }
    expect(await people(a)).toBe(2);
    expect(await people(b)).toBe(2);
  });

  it("fills the first before the next, in order", async () => {
    const { lab, world, link, people } = await setUp();
    const [a, b] = [await world({ size: 2 }), await world({ size: 2 })];
    const { code } = await link([b, a], "in-order");
    for (let n = 0; n < 3; n++) {
      expect((await t.enter(lab.slug, code)).status).toBe(200);
    }
    expect(await people(b)).toBe(2);
    expect(await people(a)).toBe(1);
  });

  it("takes no more than a world's size, and nobody once arrivals close", async () => {
    const { lab, world, link, people } = await setUp();
    const full = await world({ size: 1 });
    const { code } = await link([full]);
    expect((await t.enter(lab.slug, code)).status).toBe(200);
    expect((await t.enter(lab.slug, code)).status).toBe(403);
    expect(await people(full)).toBe(1);

    const late = await world();
    const { code: lateCode } = await link([late]);
    t.wait(13);
    expect((await t.enter(lab.slug, lateCode)).status).toBe(403);
    t.wait(-13);
    expect(await participantsIn(lab.slug)).toBe(1);
  });

  it("gives the last place to one of two arriving at once", async () => {
    const { lab, world, link, people } = await setUp();
    const only = await world({ size: 1 });
    const { code } = await link([only]);
    const results = await Promise.all([t.enter(lab.slug, code), t.enter(lab.slug, code)]);
    expect(results.map((response) => response.status).sort()).toEqual([200, 403]);
    expect(await people(only)).toBe(1);
    expect(await participantsIn(lab.slug)).toBe(1);
  });

  it("sends the second of two arriving at once on to the next world", async () => {
    const { lab, world, link, people } = await setUp();
    const [a, b] = [await world({ size: 1 }), await world({ size: 1 })];
    const { code } = await link([a, b], "in-order");
    const results = await Promise.all([t.enter(lab.slug, code), t.enter(lab.slug, code)]);
    expect(results.map((response) => response.status)).toEqual([200, 200]);
    expect(await people(a)).toBe(1);
    expect(await people(b)).toBe(1);
  });

  it("takes nobody with no link, a wrong link, or a world that's planned, paused, or closed", async () => {
    const { lab, call, world, link } = await setUp();
    const open = await world();
    const { code } = await link([open]);
    const other = await setUp();
    const { code: theirs } = await other.link([await other.world()]);

    expect((await t.enter(lab.slug)).status).toBe(403);
    expect((await t.enter(lab.slug, "not-a-real-code")).status).toBe(403);
    expect((await t.enter(lab.slug, theirs)).status).toBe(403);

    const { code: planned } = await link([await world({}, 2)]);
    expect((await t.enter(lab.slug, planned)).status).toBe(403);

    await call("POST", `/worlds/${open}/pause`);
    expect((await t.enter(lab.slug, code)).status).toBe(403);
    await call("POST", `/worlds/${open}/resume`);
    expect((await t.enter(lab.slug, code)).status).toBe(200);
    await call("POST", `/worlds/${open}/close`);
    expect((await t.enter(lab.slug, code)).status).toBe(403);

    expect(await participantsIn(lab.slug)).toBe(1);
  });

  it("takes nobody before the study is launched, or after it's stopped", async () => {
    const { lab, world, link } = await setUp(false);
    const { code } = await link([await world()]);
    expect((await t.enter(lab.slug, code)).status).toBe(403);
    await lab.launch();
    expect((await t.enter(lab.slug, code)).status).toBe(200);
    expect((await lab.stop()).status).toBe(200);
    expect((await t.enter(lab.slug, code)).status).toBe(403);
    expect(await participantsIn(lab.slug)).toBe(1);
  });

  it("signs someone back into their own world after arrivals close, with or without the link", async () => {
    const { lab, world, link, people } = await setUp();
    const mine = await world();
    const { code } = await link([mine, await world()]);
    expect((await t.enter(lab.slug, code, "p-back")).status).toBe(200);
    t.wait(20);
    for (const withLink of [code, undefined]) {
      const again = await t.enter(lab.slug, withLink, "p-back");
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual({ returning: true });
    }
    t.wait(-20);
    expect(await people(mine)).toBe(1);
  });

  it("puts an arrival in the world's arm and version, and records that they joined", async () => {
    const { lab, world, link } = await setUp();
    const few = await world({ arm: "few" });
    const { code } = await link(
      [few, await world({ size: 1 }), await world({ arm: "few" })],
      "in-order",
    );
    const entered = await t.enter(lab.slug, code, "p-arm");
    expect(cookieOf(entered)).toContain("session=");

    const [participant] = await t.db
      .select()
      .from(schema.participants)
      .where(eq(schema.participants.externalId, "p-arm"));
    const [assignment] = await t.db
      .select({
        method: schema.assignments.method,
        probability: schema.assignments.probability,
        details: schema.assignments.details,
        arm: schema.conditions.key,
        versionId: schema.assignments.studyVersionId,
      })
      .from(schema.assignments)
      .innerJoin(schema.conditions, eq(schema.conditions.id, schema.assignments.conditionId))
      .where(eq(schema.assignments.participantId, participant?.id as string));
    expect(assignment).toMatchObject({
      method: "made-world",
      arm: "few",
      versionId: lab.versionId,
      details: { worldId: few, link: code },
    });
    expect(assignment?.probability).toBeCloseTo(2 / 3);

    const events = await t.db
      .select({ type: schema.events.type, payload: schema.events.payload })
      .from(schema.events)
      .where(eq(schema.events.worldId, few));
    expect(events).toContainEqual({ type: "world.joined", payload: { link: code } });
  });

  it("can't hold another study's world, or none", async () => {
    const { call, world } = await setUp();
    const other = await setUp();
    const theirs = await other.world();
    const mixed = await call("POST", "/join-links", {
      worldIds: [await world(), theirs],
      fill: "balanced",
    });
    expect(mixed.status).toBe(403);
    expect(await mixed.json()).toMatchObject({ error: "wrong-study" });
    const none = await call("POST", "/join-links", { worldIds: [], fill: "balanced" });
    expect(none.status).toBe(422);
    expect(await none.json()).toMatchObject({ error: "invalid" });
  });
});
