import { schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** The routes participants use, acting for a seat. ADR 111. */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

async function setUp() {
  const lab = await t.lab();
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const world = (await (await call("POST", "/worlds", t.newWorld(lab.slug))).json()) as {
    id: string;
  };
  const link = (await (
    await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" })
  ).json()) as { url: string };
  const someone = await t.person(lab.slug, new URL(link.url).searchParams.get("w") as string);
  const made = (await (
    await call("POST", `/worlds/${world.id}/seats`, {
      username: "helper",
      kind: "resident",
      profile: { name: "Helper" },
    })
  ).json()) as { id: string; pseudonym: string };
  return { lab, call, worldId: world.id, someone, seat: t.asSeat(made.id), made };
}

type Feed = { posts: { id: string; body: string; author: { username: string } }[] };

describe("a seat, through the routes participants use", () => {
  it("posts where a participant sees it, by its own name, as an event from outside with no participant", async () => {
    const { someone, seat, made, worldId } = await setUp();
    const posted = await seat.post("Hello from outside");
    expect(posted.status).toBe(200);
    const { id } = (await posted.json()) as { id: string };

    const feed = (await (await someone.feed()).json()) as Feed;
    const mine = feed.posts.find((post) => post.id === id);
    expect(mine).toMatchObject({ body: "Hello from outside", author: { username: "helper" } });

    const [event] = await t.db
      .select()
      .from(schema.events)
      .where(and(eq(schema.events.worldId, worldId), eq(schema.events.type, "content.created")));
    expect(event).toMatchObject({
      source: "outside",
      participantId: null,
      actorId: made.pseudonym,
    });
  });

  it("is told when a participant replies, and a participant is told when it likes their post", async () => {
    const { someone, seat } = await setUp();
    const { id: seatPost } = (await (await seat.post("Ask me anything")).json()) as { id: string };
    const theirs = (await (await someone.post("My first post")).json()) as { id: string };

    const reply = await t.json(
      "POST",
      `/content/${seatPost}/comments`,
      { cookie: someone.cookie },
      { clientEventId: crypto.randomUUID(), occurredAt: t.now().toISOString(), body: "A question" },
    );
    expect(reply.status).toBe(200);
    expect((await seat.send("POST", `/content/${theirs.id}/like`, { active: true })).status).toBe(
      200,
    );

    const forSeat = JSON.stringify(await (await seat.get("/notifications")).json());
    expect(forSeat).toContain("reply");
    const forThem = JSON.stringify(await someone.get("/notifications"));
    expect(forThem).toContain("helper");
  });

  it("sees the feed a member of that world would", async () => {
    const { someone, seat } = await setUp();
    await someone.post("Only in this world");
    const other = await setUp();
    const feed = JSON.stringify(await (await seat.get("/feed")).json());
    expect(feed).toContain("Only in this world");
    expect(JSON.stringify(await (await other.seat.get("/feed")).json())).not.toContain(
      "Only in this world",
    );
  });

  it("can't reach the study's flow or push settings", async () => {
    const { seat } = await setUp();
    expect((await seat.get("/me/flow")).status).toBe(401);
    expect((await seat.send("POST", "/me/flow/advance", { position: 0 })).status).toBe(401);
  });

  it("can't be named by a header, a cookie, or the address", async () => {
    const { made } = await setUp();
    const tries = [
      t.app.request("/feed", { headers: { "x-seat": made.id, seat: made.id } }),
      t.app.request("/feed", { headers: { cookie: `seat=${made.id}; session=${made.id}` } }),
      t.app.request(`/feed?seat=${made.id}`),
    ];
    for (const response of await Promise.all(tries)) {
      expect(response.status).toBe(401);
    }
  });

  it("stops being anyone once it's removed", async () => {
    const { call, seat, made } = await setUp();
    await call("DELETE", `/seats/${made.id}`);
    expect((await seat.get("/feed")).status).toBe(401);
  });
});
