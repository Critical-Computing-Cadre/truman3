import { randomUUID } from "node:crypto";
import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_SEATS } from "./seats.ts";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** Seats: member accounts in a made world that something outside acts as. ADR 111. */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

async function setUp(world: Record<string, unknown> = {}) {
  const lab = await t.lab();
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const made = (await (await call("POST", "/worlds", t.newWorld(lab.slug, world))).json()) as {
    id: string;
  };
  const seat = (body: Record<string, unknown>) => call("POST", `/worlds/${made.id}/seats`, body);
  return { lab, call, worldId: made.id, seat };
}

const refused = async (response: Response, status: number, error: string) => {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error });
};

describe("a seat", () => {
  it("is made as asked, as an account from outside that isn't a participant", async () => {
    const { lab, worldId, seat } = await setUp();
    const response = await seat({
      username: "helper",
      kind: "resident",
      profile: { name: "Helper", bio: "Here to help." },
    });
    expect(response.status).toBe(200);
    const made = (await response.json()) as { id: string; pseudonym: string };
    expect(made).toMatchObject({
      username: "helper",
      kind: "resident",
      profile: { name: "Helper", bio: "Here to help." },
      worldId,
      paused: false,
    });
    const [actor] = await t.db
      .select()
      .from(schema.actors)
      .where(eq(schema.actors.id, made.pseudonym));
    expect(actor).toMatchObject({ driver: "outside", participantId: null, worldId });
    const people = await t.db
      .select()
      .from(schema.participants)
      .where(eq(schema.participants.studyId, lab.studyId));
    expect(people).toEqual([]);
  });

  it("doesn't count toward the world's size", async () => {
    const { call, worldId, seat } = await setUp({ size: 1 });
    await seat({ username: "helper", kind: "resident" });
    expect(await (await call("GET", `/worlds/${worldId}`)).json()).toMatchObject({
      people: 0,
      seats: 1,
      state: "open",
    });
  });

  it("can name an owner who is in the world", async () => {
    const { lab, call, worldId, seat } = await setUp();
    const link = (await (
      await call("POST", "/join-links", { worldIds: [worldId], fill: "balanced" })
    ).json()) as { url: string };
    await t.enter(lab.slug, new URL(link.url).searchParams.get("w") as string, "p-owner");
    const [owner] = await t.db
      .select({ id: schema.participants.id })
      .from(schema.participants)
      .where(eq(schema.participants.externalId, "p-owner"));
    const made = await seat({ username: "delegate", kind: "resident", owner: owner?.id });
    expect(made.status).toBe(200);
    expect(((await made.json()) as { owner: string }).owner).toBe(owner?.id);
    await refused(
      await seat({ username: "d2", kind: "resident", owner: "nobody" }),
      422,
      "invalid",
    );
    await refused(
      await seat({ username: "d3", kind: "resident", owner: randomUUID() }),
      422,
      "invalid",
    );
  });

  it("can't share a username, use one the site wouldn't allow, or carry unknown profile fields", async () => {
    const { seat } = await setUp();
    expect((await seat({ username: "helper", kind: "resident" })).status).toBe(200);
    await refused(await seat({ username: "helper", kind: "resident" }), 422, "invalid");
    await refused(await seat({ username: "ann", kind: "resident" }), 422, "invalid");
    await refused(await seat({ username: "has spaces", kind: "resident" }), 422, "invalid");
    await refused(await seat({ username: "..", kind: "resident" }), 422, "invalid");
    await refused(
      await seat({ username: "other", kind: "resident", profile: { startsFollowed: true } }),
      422,
      "invalid",
    );
  });

  it("can't be a stand-in yet", async () => {
    const { seat } = await setUp();
    await refused(await seat({ username: "pretend", kind: "stand-in" }), 422, "invalid");
  });

  it("is refused once the world has its fill of seats, or has closed", async () => {
    const { call, worldId, seat } = await setUp();
    for (let n = 0; n < MAX_SEATS; n++) {
      expect((await seat({ username: `seat-${n}`, kind: "resident" })).status).toBe(200);
    }
    await refused(await seat({ username: "one-more", kind: "resident" }), 422, "invalid");
    await call("POST", `/worlds/${worldId}/close`);
    await refused(await seat({ username: "late", kind: "resident" }), 409, "world-closed");
  });

  it("pauses, resumes, and is removed, and stays removed", async () => {
    const { call, worldId, seat } = await setUp();
    const { id } = (await (await seat({ username: "helper", kind: "resident" })).json()) as {
      id: string;
    };
    expect(await (await call("POST", `/seats/${id}/pause`)).json()).toMatchObject({ paused: true });
    expect(await (await call("POST", `/seats/${id}/resume`)).json()).toMatchObject({
      paused: false,
    });
    const removed = await call("DELETE", `/seats/${id}`);
    expect(removed.status).toBe(200);
    await refused(await call("POST", `/seats/${id}/pause`), 404, "not-found");
    await refused(await call("DELETE", `/seats/${id}`), 404, "not-found");
    expect(await (await call("GET", `/worlds/${worldId}`)).json()).toMatchObject({ seats: 0 });
  });

  it("answers another study's grant 404 on every route, as it does a made-up seat", async () => {
    const { worldId, seat } = await setUp();
    const other = await setUp();
    const { id } = (await (await seat({ username: "helper", kind: "resident" })).json()) as {
      id: string;
    };
    await refused(
      await other.call("POST", `/worlds/${worldId}/seats`, { username: "x", kind: "resident" }),
      404,
      "not-found",
    );
    for (const seatId of [id, randomUUID(), "not-an-id"]) {
      await refused(await other.call("POST", `/seats/${seatId}/pause`), 404, "not-found");
      await refused(await other.call("POST", `/seats/${seatId}/resume`), 404, "not-found");
      await refused(await other.call("DELETE", `/seats/${seatId}`), 404, "not-found");
    }
  });
});
