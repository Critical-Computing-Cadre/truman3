import { recordEvent, schema } from "@truman3/db";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { deleteParticipant } from "@truman3/study-import";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** The record: a made world's events, read after a cursor. ADR 111. */

let t: CommonsTest;
const storage = createStorage(storageConfigFromEnv());
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  storage.close();
  await t.destroy();
});

const BEATS = `
beats:
  - { id: welcome, when: { time: "0:01" }, do: { action: post, actor: ann, text: Welcome from the cast } }
`;

interface Event {
  id: string;
  cursor: string;
  worldId: string;
  at: string;
  actor: { pseudonym: string; kind: string };
  action: string;
  class: string;
  target?: { type: string; id: string };
  inReplyTo?: { type: string; id: string };
  watched?: string;
  payload: Record<string, unknown>;
  wiped: boolean;
}
interface Page {
  events: Event[];
  next: string | null;
}

async function setUp(extra = "") {
  const lab = await t.lab({
    beats: BEATS,
    extra: `platform: { style: text, features: { removal: true, autoRules: true, following: true } }\n${extra}`,
    files: {
      "auto-rules.csv":
        "id,on,match,action,actor,after,message\nsure,both,are you sure,confirm,ann,0:00,Really?\n",
    },
  });
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const world = (await (await call("POST", "/worlds", t.newWorld(lab.slug))).json()) as {
    id: string;
  };
  const link = (await (
    await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" })
  ).json()) as { url: string };
  const code = new URL(link.url).searchParams.get("w") as string;
  const seat = (await (
    await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" })
  ).json()) as { id: string; pseudonym: string };
  let n = 0;
  const act = (action: string, input: object) =>
    call("POST", `/seats/${seat.id}/act`, { action, input, clientId: `client-record-${n++}` });
  const record = async (query = "") =>
    (await (await call("GET", `/worlds/${world.id}/record${query}`)).json()) as Page;
  const join = (externalId: string) => t.person(lab.slug, code, `recruit-${lab.id}-${externalId}`);
  return { lab, call, worldId: world.id, code, seat, act, record, join };
}

const participantOf = async (worldId: string) => {
  const [row] = await t.db
    .select({ id: schema.worldMemberships.participantId })
    .from(schema.worldMemberships)
    .where(eq(schema.worldMemberships.worldId, worldId));
  return row?.id as string;
};

describe("the record", () => {
  it("leaves a participant's answers to the study's questions out", async () => {
    const lab = await t.lab({
      beats: `
beats:
  - { id: daily, per: participant, when: { time: "0:00" }, do: { action: ask, questions: [{ id: norm, text: How many object?, type: scale }] } }
`,
    });
    const call = t.commons((await lab.grant()).token);
    await lab.launch();
    const world = (await (await call("POST", "/worlds", t.newWorld(lab.slug))).json()) as {
      id: string;
    };
    const link = (await (
      await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" })
    ).json()) as { url: string };
    const someone = await t.person(lab.slug, new URL(link.url).searchParams.get("w") as string);
    const { questions } = await someone.get<{ questions: { id: string }[] }>("/questions");
    const answered = await t.app.request(`/questions/${questions[0]?.id}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: someone.cookie },
      body: JSON.stringify({
        clientEventId: crypto.randomUUID(),
        occurredAt: t.now().toISOString(),
        answers: { norm: 2 },
      }),
    });
    expect(answered.status).toBe(200);
    const page = (await (await call("GET", `/worlds/${world.id}/record?limit=500`)).json()) as Page;
    const event = page.events.find(({ action }) => action === "question.answered");
    expect(event?.class).toBe("answer");
    expect(event?.payload.answers).toBeUndefined();
  });

  it("says what a reply replies to, and nothing for a post", async () => {
    const { act, record } = await setUp();
    const wrote = (await (await act("post", { text: "a post" })).json()) as { eventId: string };
    const events = async () => (await record("?limit=500")).events;
    const first = (await events()).find((event) => event.id === wrote.eventId);
    expect(first?.inReplyTo).toBeUndefined();
    const replied = (await (
      await act("comment", { on: first?.target?.id, text: "a reply" })
    ).json()) as { eventId: string };
    const second = (await events()).find((event) => event.id === replied.eventId);
    expect(second).toMatchObject({ class: "reply", inReplyTo: first?.target });
  });

  it("says it's open", async () => {
    const { call } = await setUp();
    expect(await (await call("GET", "/about")).json()).toMatchObject({
      doors: { worlds: true, seats: true, record: true, clock: false },
    });
  });

  it("gives events in order, a page at a time", async () => {
    const { act, record } = await setUp();
    for (let i = 0; i < 5; i++) {
      await act("post", { text: `post ${i}` });
    }
    const first = await record("?limit=3");
    expect(first.events).toHaveLength(3);
    expect(first.next).toBe(first.events[2]?.cursor);
    const rest = await record(`?after=${first.next}&limit=500`);
    const all = [...first.events, ...rest.events];
    expect(all.map((event) => event.payload.text)).toEqual([0, 1, 2, 3, 4].map((i) => `post ${i}`));
    expect(all.map((event) => Number(event.cursor))).toEqual(
      [...all.map((event) => Number(event.cursor))].sort((a, b) => a - b),
    );
    expect(new Set(all.map((event) => event.id)).size).toBe(5);

    const empty = await record(`?after=${rest.next}`);
    expect(empty).toEqual({ events: [], next: null });
    expect((await record(`?after=${rest.next}`)).events).toEqual([]);
  });

  it("says who, what kind, and which class, for a participant and a seat", async () => {
    const { act, record, join, worldId, seat } = await setUp();
    const someone = await join("p1");
    const pseudonym = await participantOf(worldId);
    const { id: postId } = (await (await someone.post("from a person")).json()) as { id: string };
    await act("comment", { on: postId, text: "from the seat" });

    const { events } = await record("?limit=500");
    expect(events.find((event) => event.class === "join")).toMatchObject({
      action: "world.joined",
      actor: { pseudonym, kind: "participant" },
      worldId,
    });
    expect(events.find((event) => event.class === "write")).toMatchObject({
      action: "content.created",
      actor: { pseudonym, kind: "participant" },
      target: { type: "content", id: postId },
      payload: { kind: "post", text: "from a person" },
      wiped: false,
    });
    expect(events.find((event) => event.class === "reply")).toMatchObject({
      actor: { pseudonym: seat.pseudonym, kind: "resident" },
      payload: { kind: "comment", text: "from the seat" },
    });
    expect(events.map((event) => event.action)).not.toContain("session.started");
  });

  it("has what the cast does while the world runs, as cast, with its words", async () => {
    const { record, join } = await setUp();
    const someone = await join("p1");
    t.wait(1);
    await someone.get("/me");
    await someone.feed();
    t.wait(-1);
    const { events } = await record("?limit=500");
    const cast = events.filter((event) => event.actor.kind === "cast");
    expect(cast).toHaveLength(1);
    expect(cast[0]).toMatchObject({
      class: "write",
      payload: { kind: "post", text: "Welcome from the cast" },
    });
    // The scripted post in posts.csv comes due by its time, and isn't an event.
    expect(JSON.stringify(events)).not.toContain("hello");
  });

  it("never has another world's events", async () => {
    const one = await setUp();
    await one.act("post", { text: "in world one" });
    const [second] = [
      (await (await one.call("POST", "/worlds", t.newWorld(one.lab.slug))).json()) as {
        id: string;
      },
    ];
    const other = (await (await one.call("GET", `/worlds/${second.id}/record`)).json()) as Page;
    expect(other.events).toEqual([]);
    const elsewhere = await setUp();
    expect((await elsewhere.call("GET", `/worlds/${one.worldId}/record`)).status).toBe(404);
  });

  it("has no IP address, device, or recruitment ID in it", async () => {
    const { record, join, act } = await setUp("privacy: { storeIpAddress: true }");
    const someone = await join("p1");
    await someone.post("hello there");
    await act("post", { text: "and from me" });
    const text = JSON.stringify(await record("?limit=500"));
    for (const secret of ["ipAddress", "browser", "device", "externalId", "recruit-"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("gives a removed post back wiped, without its words", async () => {
    const { lab, act, record } = await setUp();
    const { result } = (await (await act("post", { text: "soon gone" })).json()) as {
      result: { id: string };
    };
    await lab.admin("POST", `/admin/studies/${lab.studyId}/live/${result.id}/remove`, {});
    const { events } = await record("?limit=500");
    const made = events.find((event) => event.action === "content.created");
    expect(made).toMatchObject({ wiped: true, payload: { kind: "post" } });
    expect(JSON.stringify(made)).not.toContain("soon gone");
    expect(events.find((event) => event.class === "moderate")).toMatchObject({
      action: "moderation.removed_live",
      actor: { kind: "cast" },
      target: { type: "content", id: result.id },
    });
  });
});

describe("what the record keeps to itself, and how it names people", () => {
  it("doesn't carry words a rule stopped someone from posting", async () => {
    const { record, join } = await setUp();
    const someone = await join("p1");
    await someone.post("are you sure nobody reads this");
    const text = JSON.stringify(await record("?limit=500"));
    expect(text).toContain("moderation.rule_fired");
    expect(text).not.toContain("nobody reads this");
    expect(text).not.toContain("unpostedText");
  });

  it("names a member something was done to by the same pseudonym their own events carry", async () => {
    const { act, record, join, worldId } = await setUp();
    const someone = await join("p1");
    const pseudonym = await participantOf(worldId);
    const me = await someone.get<{ username: string }>("/me");
    expect((await act("follow", { who: me.username })).status).toBe(200);
    const { events } = await record("?limit=500");
    expect(events.find((event) => event.action === "actor.followed")).toMatchObject({
      class: "react",
      target: { type: "member", id: pseudonym },
    });
  });

  it("puts each member's pseudonym beside their username in what a seat sees", async () => {
    const { call, seat, join, worldId } = await setUp();
    const someone = await join("p1");
    const pseudonym = await participantOf(worldId);
    await someone.post("who wrote this?");
    const looked = (await (
      await call("POST", `/seats/${seat.id}/look`, { action: "read_feed", input: {} })
    ).json()) as { result: { posts: { body: string; author: Record<string, string> }[] } };
    const theirs = looked.result.posts.find((post) => post.body === "who wrote this?");
    expect(theirs?.author.pseudonym).toBe(pseudonym);
    const scripted = looked.result.posts.find((post) => post.body === "hello");
    expect(scripted?.author.username).toBe("ann");
    expect(scripted?.author.pseudonym).toMatch(/^[0-9a-f-]{36}$/);
    // A participant's own feed is as it always was.
    const own = JSON.stringify(await (await someone.feed()).json());
    expect(own).not.toContain("pseudonym");
  });
});

describe("withdrawing, in the record", () => {
  it("leaves one member.withdrawn with their pseudonym and none of their earlier events, and an old cursor still works", async () => {
    const { act, record, join, worldId } = await setUp();
    const someone = await join("p1");
    const pseudonym = await participantOf(worldId);
    await someone.post("mine, for now");
    await act("post", { text: "the seat's" });
    const before = await record("?limit=500");
    expect(before.events.filter((event) => event.actor.pseudonym === pseudonym).length).toBe(2);

    await deleteParticipant(t.db, storage, pseudonym, "asked to leave", "test");

    const again = await record("?limit=500");
    expect(again.events.filter((event) => event.actor.pseudonym === pseudonym)).toMatchObject([
      { action: "member.withdrawn", class: "withdraw", actor: { pseudonym, kind: "participant" } },
    ]);
    expect(JSON.stringify(again)).not.toContain("mine, for now");
    expect(JSON.stringify(again)).toContain("the seat's");

    const after = await record(`?after=${before.next}&limit=500`);
    expect(after.events.map((event) => event.class)).toEqual(["withdraw"]);
  });

  it("writes no such event for a world that wasn't made on request", async () => {
    const lab = await t.lab({ worlds: "{ size: 2, waitMinutes: 0 }" });
    await lab.launch();
    await t.person(lab.slug);
    await t.person(lab.slug);
    const [member] = await t.db
      .select({ id: schema.participants.id })
      .from(schema.participants)
      .where(eq(schema.participants.studyId, lab.studyId));
    await deleteParticipant(t.db, storage, member?.id as string, "asked to leave", "test");
    const left = await t.db
      .select({ type: schema.events.type, seq: schema.events.recordSeq })
      .from(schema.events)
      .where(eq(schema.events.studyVersionId, lab.versionId));
    expect(left.map(({ type }) => type)).not.toContain("member.withdrawn");
    expect(left.every(({ seq }) => seq === null)).toBe(true);
  });
});

describe("the order events are saved in", () => {
  const event = (worldId: string, studyVersionId: string) => ({
    type: "space.joined" as const,
    payload: { space: "test" },
    worldId,
    studyVersionId,
    source: "system" as const,
    occurredAt: new Date(),
  });
  const settled = async (promise: Promise<unknown>) => {
    let done = false;
    void promise.then(() => {
      done = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return done;
  };

  it("is one at a time in a made world, so a later number is never visible before an earlier one", async () => {
    const { lab, worldId, record } = await setUp();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstRecorded = () => {};
    const started = new Promise<void>((resolve) => {
      firstRecorded = resolve;
    });
    const first = t.db.transaction(async (tx) => {
      await recordEvent(tx, event(worldId, lab.versionId));
      firstRecorded();
      await held;
    });
    await started;
    const second = t.db.transaction((tx) => recordEvent(tx, event(worldId, lab.versionId)));
    expect(await settled(second)).toBe(false);
    expect((await record()).events).toEqual([]);
    release();
    await Promise.all([first, second]);
    const { events } = await record();
    expect(events).toHaveLength(2);
    expect(Number(events[0]?.cursor)).toBeLessThan(Number(events[1]?.cursor));
    expect(Number(events[0]?.id)).toBeLessThan(Number(events[1]?.id));
  });

  it("doesn't deadlock with someone arriving, who holds the world's row while they join", async () => {
    const { lab, worldId } = await setUp();
    let rowHeld = () => {};
    const holding = new Promise<void>((resolve) => {
      rowHeld = resolve;
    });
    // As joining does: the world's row first, then an event in that world.
    const arriving = t.db.transaction(async (tx) => {
      await tx.select().from(schema.worlds).where(eq(schema.worlds.id, worldId)).for("update");
      rowHeld();
      await new Promise((resolve) => setTimeout(resolve, 300));
      await recordEvent(tx, event(worldId, lab.versionId));
    });
    await holding;
    // As a like does: an event first.
    const acting = t.db.transaction((tx) => recordEvent(tx, event(worldId, lab.versionId)));
    await expect(Promise.all([arriving, acting])).resolves.toBeDefined();
  });

  it("takes no lock in a world that wasn't made on request", async () => {
    const lab = await t.lab({ worlds: "{ size: 2, waitMinutes: 0 }" });
    await lab.launch();
    await t.person(lab.slug);
    const [world] = await t.db
      .select({ id: schema.worlds.id })
      .from(schema.worlds)
      .where(eq(schema.worlds.studyVersionId, lab.versionId));
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let firstRecorded = () => {};
    const started = new Promise<void>((resolve) => {
      firstRecorded = resolve;
    });
    const first = t.db.transaction(async (tx) => {
      await recordEvent(tx, event(world?.id as string, lab.versionId));
      firstRecorded();
      await held;
    });
    await started;
    const second = t.db.transaction((tx) =>
      recordEvent(tx, event(world?.id as string, lab.versionId)),
    );
    expect(await settled(second)).toBe(true);
    release();
    await first;
  });
});
