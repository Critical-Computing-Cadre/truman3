import { schema } from "@truman3/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** What people inside a made world meet when it's paused or closed. ADR 110. */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

async function setUp(study?: Parameters<CommonsTest["lab"]>[0]) {
  const lab = await t.lab(study);
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const made = (await (await call("POST", "/worlds", t.newWorld(lab.slug))).json()) as {
    id: string;
  };
  const link = (await (
    await call("POST", "/join-links", { worldIds: [made.id], fill: "balanced" })
  ).json()) as { url: string };
  const code = new URL(link.url).searchParams.get("w") as string;
  const someone = await t.person(lab.slug, code);
  expect(someone.status).toBe(200);
  return { lab, call, worldId: made.id, someone };
}

describe("inside a made world", () => {
  it("refuses a post while it's paused, says so in the flow, and carries on after", async () => {
    const { call, worldId, someone } = await setUp();
    expect((await someone.post("before")).status).toBe(200);

    await call("POST", `/worlds/${worldId}/pause`);
    const refused = await someone.post("during");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({
      error: "This site is paused for a moment. Please come back soon.",
    });
    expect(await someone.flow()).toMatchObject({ step: "feed", paused: true });

    await call("POST", `/worlds/${worldId}/resume`);
    expect((await someone.post("after")).status).toBe(200);
    expect((await someone.flow()).paused).toBeUndefined();
  });

  it("still shows the feed while it's paused", async () => {
    const { call, worldId, someone } = await setUp();
    await call("POST", `/worlds/${worldId}/pause`);
    expect((await someone.feed()).status).toBe(200);
  });

  it("ends the site when it's closed: the flow moves on, and a post is refused", async () => {
    const { call, worldId, someone } = await setUp();
    expect((await someone.flow()).step).toBe("feed");
    await call("POST", `/worlds/${worldId}/close`);
    expect((await someone.flow()).step).toBe("exit");
    const refused = await someone.post("too late");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "This site has closed." });
  });

  it("is closed at its closing time without anyone calling", async () => {
    const { someone } = await setUp();
    t.wait(47);
    expect((await someone.flow()).step).toBe("feed");
    expect((await someone.post("near the end")).status).toBe(200);
    t.wait(2);
    expect((await someone.flow()).step).toBe("exit");
    expect((await someone.post("after the end")).status).toBe(409);
    t.wait(-49);
  });
});

describe("a profile in a made world", () => {
  const changeProfile = (cookie: string) =>
    t.json("POST", "/me/profile", { cookie }, { name: "Someone Else" });

  it("can't be changed while the world is paused, or once it's closed", async () => {
    const { call, worldId, someone } = await setUp();
    await call("POST", `/worlds/${worldId}/pause`);
    const paused = await changeProfile(someone.cookie);
    expect(paused.status).toBe(409);
    expect(await paused.json()).toEqual({
      error: "This site is paused for a moment. Please come back soon.",
    });
    await call("POST", `/worlds/${worldId}/resume`);
    expect((await changeProfile(someone.cookie)).status).not.toBe(409);
    await call("POST", `/worlds/${worldId}/close`);
    expect((await changeProfile(someone.cookie)).status).toBe(409);
  });
});

describe("a study without made worlds", () => {
  it("never meets the gate", async () => {
    const lab = await t.lab({ worlds: "{ size: 2, waitMinutes: 0 }" });
    await lab.launch();
    const someone = await t.person(lab.slug);
    expect(someone.status).toBe(200);
    expect((await someone.post("hello")).status).toBe(200);
    expect((await someone.flow()).paused).toBeUndefined();
  });
});

describe("withdrawing from a made world", () => {
  it("leaves the world there for the others still to come, even if they were the only one in it", async () => {
    const { lab, call, worldId } = await setUp();
    const [participant] = await t.db
      .select({ id: schema.participants.id })
      .from(schema.participants)
      .where(eq(schema.participants.studyId, lab.studyId));
    await t.db.execute(
      sql`select delete_participant_data(${participant?.id}::uuid, 'asked to leave', 'test')`,
    );

    const world = await call("GET", `/worlds/${worldId}`);
    expect(world.status).toBe(200);
    expect(await world.json()).toMatchObject({ state: "open", people: 0 });
    const [gone] = await t.db
      .select({ id: schema.participants.id })
      .from(schema.participants)
      .where(eq(schema.participants.studyId, lab.studyId));
    expect(gone).toBeUndefined();
  });
});
