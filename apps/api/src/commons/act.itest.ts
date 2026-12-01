import { schema } from "@truman3/db";
import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** What a seat can do and see, and doing it: the catalog, act, and look. ADR 111. */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

const FEATURES = "platform: { style: text, features: { messages: true, likes: true } }";

async function setUp(options: { extra?: string; opensIn?: number } = {}) {
  const lab = await t.lab({ extra: options.extra ?? FEATURES });
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const world = (await (
    await call("POST", "/worlds", t.newWorld(lab.slug, {}, options.opensIn))
  ).json()) as { id: string };
  const seat = (await (
    await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" })
  ).json()) as { id: string; pseudonym: string };
  let n = 0;
  const act = (action: string, input: object, clientId = `client-${Date.now()}-${n++}`) =>
    call("POST", `/seats/${seat.id}/act`, { action, input, clientId });
  const look = (action: string, input: object = {}) =>
    call("POST", `/seats/${seat.id}/look`, { action, input });
  const counts = async () => {
    const [events] = await t.db
      .select({ total: count() })
      .from(schema.events)
      .where(eq(schema.events.worldId, world.id));
    const [shown] = await t.db
      .select({ total: count() })
      .from(schema.feedImpressions)
      .where(eq(schema.feedImpressions.worldId, world.id));
    return { events: events?.total ?? 0, shown: shown?.total ?? 0 };
  };
  return { lab, call, worldId: world.id, seat, act, look, counts };
}

const refused = async (response: Response, status: number, error: string) => {
  expect(response.status).toBe(status);
  const body = (await response.json()) as { error: string; message: string };
  expect(body.error).toBe(error);
  return body.message;
};

type Catalog = { name: string; kind: string; class: string; description: string; input: object }[];

describe("the catalog", () => {
  it("gives every action a class and a schema", async () => {
    const { call, seat } = await setUp();
    const response = await call("GET", `/seats/${seat.id}/catalog`);
    expect(response.status).toBe(200);
    const catalog = (await response.json()) as Catalog;
    expect(catalog.find(({ name }) => name === "post")).toMatchObject({
      kind: "act",
      class: "write",
      input: { type: "object", required: ["text"] },
    });
    expect(catalog.find(({ name }) => name === "read_feed")).toMatchObject({
      kind: "look",
      class: "look",
    });
    expect(catalog.find(({ name }) => name === "comment")?.class).toBe("reply");
    expect(catalog.find(({ name }) => name === "message")?.class).toBe("message");
    for (const action of catalog) {
      expect(action.description.length).toBeGreaterThan(0);
      expect(action.input).toMatchObject({ type: "object" });
    }
  });

  it("leaves out what the study has turned off", async () => {
    const { call, seat } = await setUp({
      extra: "platform: { style: text, features: { messages: false, likes: false } }",
    });
    const names = ((await (await call("GET", `/seats/${seat.id}/catalog`)).json()) as Catalog).map(
      ({ name }) => name,
    );
    expect(names).toContain("post");
    expect(names).not.toContain("message");
    expect(names).not.toContain("read_messages");
    expect(names).not.toContain("like");
  });
});

describe("acting and looking", () => {
  it("lets a seat see what it wrote", async () => {
    const { act, look } = await setUp();
    const done = await act("post", { text: "hello from a seat" });
    expect(done.status).toBe(200);
    const { eventId, result } = (await done.json()) as { eventId: string; result: { id: string } };
    expect(eventId).toMatch(/^\d+$/);
    expect(result.id).toMatch(/^[0-9a-f-]{36}$/);
    const feed = await look("read_feed");
    expect(feed.status).toBe(200);
    expect(JSON.stringify(await feed.json())).toContain("hello from a seat");
  });

  it("does the same client id once, however often it's sent", async () => {
    const { act, worldId } = await setUp();
    const first = (await (await act("post", { text: "once" }, "client-0002")).json()) as {
      eventId: string;
    };
    const again = (await (await act("post", { text: "once" }, "client-0002")).json()) as {
      eventId: string;
    };
    expect(again.eventId).toBe(first.eventId);

    const both = await Promise.all([
      act("post", { text: "at once" }, "client-0003"),
      act("post", { text: "at once" }, "client-0003"),
    ]);
    const ids = await Promise.all(
      both.map(async (r) => ((await r.json()) as { eventId: string }).eventId),
    );
    expect(ids[0]).toBe(ids[1]);
    const made = await t.db
      .select()
      .from(schema.events)
      .where(and(eq(schema.events.worldId, worldId), eq(schema.events.type, "content.created")));
    expect(made).toHaveLength(2);
  });

  it("still returns a repeat's first result after the seat is paused or the world has closed", async () => {
    const { call, worldId, seat, act } = await setUp();
    const post = await (await act("post", { text: "said once" }, "client-0020")).json();
    const liked = await (
      await act("like", { on: (post as { result: { id: string } }).result.id }, "client-0021")
    ).json();

    await call("POST", `/seats/${seat.id}/pause`);
    expect(await (await act("post", { text: "said once" }, "client-0020")).json()).toEqual(post);
    expect(
      await (
        await act("like", { on: (post as { result: { id: string } }).result.id }, "client-0021")
      ).json(),
    ).toEqual(liked);
    await refused(await act("post", { text: "new" }, "client-0022"), 409, "seat-paused");

    await call("POST", `/seats/${seat.id}/resume`);
    await call("POST", `/worlds/${worldId}/close`);
    expect(await (await act("post", { text: "said once" }, "client-0020")).json()).toEqual(post);
    await refused(await act("post", { text: "new" }, "client-0023"), 409, "world-closed");
  });

  it("can comment, like, and message, each as its own action", async () => {
    const { act } = await setUp();
    const post = (await (await act("post", { text: "first" })).json()) as {
      result: { id: string };
    };
    expect((await act("comment", { on: post.result.id, text: "and a reply" })).status).toBe(200);
    expect((await act("like", { on: post.result.id })).status).toBe(200);
    expect((await act("unlike", { on: post.result.id })).status).toBe(200);
    expect((await act("message", { to: "ann", text: "hi Ann" })).status).toBe(200);
  });

  it("refuses an action it doesn't have, and input that doesn't fit", async () => {
    const { act, look } = await setUp();
    await refused(await act("fly", {}), 422, "unknown-action");
    await refused(await look("post", { text: "not a look" }), 422, "unknown-action");
    await refused(await act("read_feed", {}), 422, "unknown-action");
    await refused(await act("post", {}), 422, "invalid");
    await refused(await act("post", { text: "x", extra: 1 }), 422, "invalid");
    await refused(await act("comment", { on: "not-an-id", text: "x" }), 422, "invalid");
    await refused(await act("message", { to: "..", text: "x" }), 422, "invalid");
    await refused(await look("read_messages", { with: "." }), 422, "invalid");
    await refused(
      await act("comment", { on: "01a22584-f0d1-79ab-bc88-456a35e24695", text: "x" }),
      422,
      "invalid",
    );
  });

  it("says why when the world or the seat isn't ready", async () => {
    const planned = await setUp({ opensIn: 2 });
    await refused(await planned.act("post", { text: "early" }), 409, "world-not-open");
    await refused(await planned.look("read_feed"), 409, "world-not-open");

    const { call, worldId, seat, act, look, counts } = await setUp();
    const before = await counts();
    await call("POST", `/worlds/${worldId}/pause`);
    await refused(await act("post", { text: "paused" }), 409, "world-paused");
    await call("POST", `/worlds/${worldId}/resume`);
    await call("POST", `/seats/${seat.id}/pause`);
    await refused(await act("post", { text: "seat paused" }), 409, "seat-paused");
    await refused(await look("read_feed"), 409, "seat-paused");
    await call("POST", `/seats/${seat.id}/resume`);
    await call("POST", `/worlds/${worldId}/close`);
    await refused(await act("post", { text: "closed" }), 409, "world-closed");
    expect(await counts()).toEqual(before);
  });

  it("is 404 for a removed seat, whose post stays, and for another study's", async () => {
    const { call, seat, act, look } = await setUp();
    await act("post", { text: "what I leave behind" });
    const other = await setUp();
    await refused(
      await other.call("POST", `/seats/${seat.id}/act`, {
        action: "post",
        input: { text: "x" },
        clientId: "client-9999",
      }),
      404,
      "not-found",
    );
    await refused(await other.call("GET", `/seats/${seat.id}/catalog`), 404, "not-found");
    await call("DELETE", `/seats/${seat.id}`);
    await refused(await act("post", { text: "gone" }), 404, "not-found");
    await refused(await look("read_feed"), 404, "not-found");
  });

  it("leaves no trace when it looks", async () => {
    const { act, look, counts } = await setUp();
    await act("post", { text: "something to see" });
    const before = await counts();
    for (const action of ["read_feed", "read_notifications", "read_messages"]) {
      expect((await look(action)).status).toBe(200);
    }
    expect((await look("read_messages", { with: "ann" })).status).toBe(200);
    expect(await counts()).toEqual(before);
  });
});

describe("votes between residents and participants (ADR 119)", () => {
  const VOTES = "platform: { style: text, features: { votes: true } }";

  /** A world with a seat and a participant who came in through a join link. */
  async function withParticipant() {
    const { call, worldId, act, look, lab } = await setUp({ extra: VOTES });
    const link = (await (
      await call("POST", "/join-links", { worldIds: [worldId], fill: "balanced" })
    ).json()) as { url: string };
    const someone = await t.person(lab.slug, new URL(link.url).searchParams.get("w") as string);
    const send = (url: string, body: object) =>
      t.app.request(url, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: someone.cookie },
        body: JSON.stringify({
          clientEventId: crypto.randomUUID(),
          occurredAt: t.now().toISOString(),
          ...body,
        }),
      });
    type Item = { id: string; body: string; ups: number; downs: number };
    const theirFeed = async () =>
      (await someone.get<{ posts: (Item & { comments: Item[] })[] }>("/feed")).posts;
    return { act, look, send, theirFeed };
  }

  it("a resident's downvote moves a comment for a participant", async () => {
    const { act, send, theirFeed } = await withParticipant();
    const [p1] = await theirFeed();
    const made = await send(`/content/${p1?.id}/comments`, { body: "my comment" });
    expect(made.status).toBe(200);
    const { id } = (await made.json()) as { id: string };

    expect((await act("downvote", { on: id })).status).toBe(200);

    const [seen] = await theirFeed();
    expect(seen?.comments.find((item) => item.id === id)?.downs).toBe(1);
  });

  it("a seat's look counts the participant's votes, and leaves out only its own", async () => {
    const { act, look, send, theirFeed } = await withParticipant();
    const [p1] = await theirFeed();
    expect((await send(`/content/${p1?.id}/vote`, { value: "up" })).status).toBe(200);
    expect((await act("upvote", { on: p1?.id })).status).toBe(200);

    const looked = JSON.stringify(await (await look("read_feed")).json());
    // One from the participant, and the seat's own, counted once.
    expect(looked).toContain(`"id":"${p1?.id}"`);
    const posts = (JSON.parse(looked) as { result: { posts: { id: string; ups: number }[] } })
      .result.posts;
    expect(posts.find((post) => post.id === p1?.id)?.ups).toBe(2);
    expect((await theirFeed())[0]?.ups).toBe(2);
  });
});

describe("reading a post's own page", () => {
  const FORUM =
    "platform: { style: text, template: forum, features: { spaces: false, titles: false } }";

  it("shows a post's comments where the feed leaves them for its page", async () => {
    const { act, look } = await setUp({ extra: FORUM });
    const made = (await (await act("post", { text: "a question" })).json()) as {
      result: { id: string };
    };
    expect((await act("comment", { on: made.result.id, text: "an answer" })).status).toBe(200);

    expect(JSON.stringify(await (await look("read_feed")).json())).not.toContain("an answer");
    const page = await look("read_post", { post: made.result.id });
    expect(page.status).toBe(200);
    expect(JSON.stringify(await page.json())).toContain("an answer");
  });

  it("isn't there without post pages", async () => {
    const { call, seat } = await setUp();
    const catalog = (await (await call("GET", `/seats/${seat.id}/catalog`)).json()) as {
      name: string;
    }[];
    expect(catalog.map(({ name }) => name)).not.toContain("read_post");
  });
});

describe("a resident paused partway (the norms study's day 3)", () => {
  it("stops acting, and what it wrote and its votes stay for everyone", async () => {
    const { call, seat, act, worldId, lab } = await setUp({
      extra: "platform: { style: text, features: { votes: true } }",
    });
    const link = (await (
      await call("POST", "/join-links", { worldIds: [worldId], fill: "balanced" })
    ).json()) as { url: string };
    const someone = await t.person(lab.slug, new URL(link.url).searchParams.get("w") as string);
    type Item = { id: string; body: string; ups: number };
    const feed = async () => (await someone.get<{ posts: Item[] }>("/feed")).posts;
    const [p1] = await feed();
    const wrote = (await (await act("post", { text: "an objection" })).json()) as {
      result: { id: string };
    };
    expect((await act("upvote", { on: p1?.id })).status).toBe(200);

    expect((await call("POST", `/seats/${seat.id}/pause`)).status).toBe(200);

    expect((await act("post", { text: "still here?" })).status).toBe(409);
    const after = await feed();
    expect(after.some(({ id }) => id === wrote.result.id)).toBe(true);
    expect(after.find(({ id }) => id === p1?.id)?.ups).toBe(1);
  });
});
