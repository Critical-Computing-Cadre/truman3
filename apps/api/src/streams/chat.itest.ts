import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** A stream's chat, as its page gets it: scripted lines ahead of time, and what's arrived. ADR 113. */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

const SECOND = 1 / 60;

// Someone arrives 720 seconds into "launch".
const CHAT = [
  "id,stream,actor,seconds,text,condition",
  "old,launch,ben,600,long gone,",
  "recent,launch,ben,700,just before you came,",
  "next,launch,ann,725,just after,",
  "later,launch,ben,770,a bit later,",
  "far,launch,ben,900,much later,",
  "for-b,launch,ben,730,only for b,b",
  "other,soon,ben,5,in another stream,",
  "",
].join("\n");

interface Line {
  id: string;
  at: number;
  text: string;
  author: { username: string; name: string; isViewer: boolean; moderator?: boolean };
}
interface Chat {
  scripted: Line[];
  arrived: Line[];
  scriptedThrough: number;
  arrivedAfter: string;
}

async function setUp(options: Parameters<StreamsTest["study"]>[0] = {}) {
  const { slug, versionId } = await t.study({
    chat: CHAT,
    arms: "[{ key: a }, { key: b, weight: 0 }]",
    ...options,
  });
  const someone = await t.person(slug);
  const here = async (body: object = {}, channel = "ann") =>
    ((await (await someone.post(`/streams/${channel}/here`, body)).json()) as { chat?: Chat }).chat;
  return { slug, versionId, someone, here };
}

const texts = (lines: Line[] = []) => lines.map(({ text }) => text);

describe("a stream's chat", () => {
  it("starts with the last 30 seconds' worth, and has the next minute ready", async () => {
    const { here } = await setUp();
    const chat = await here();
    expect(texts(chat?.scripted)).toEqual(["just before you came", "just after", "a bit later"]);
    expect(chat?.scripted.map(({ at }) => at)).toEqual([700, 725, 770]);
    expect(chat?.scriptedThrough).toBe(780);
    expect(chat?.scripted[1]?.author).toMatchObject({
      username: "ann",
      name: "Ann",
      isViewer: false,
    });
  });

  it("gives only what's new when the page says how far it has", async () => {
    const { here } = await setUp();
    const first = await here();
    t.wait(2 * SECOND);
    const again = await here({ scriptedThrough: first?.scriptedThrough });
    expect(again?.scripted).toEqual([]);
    expect(again?.scriptedThrough).toBe(782);
    t.wait(120 * SECOND);
    const later = await here({ scriptedThrough: again?.scriptedThrough });
    expect(texts(later?.scripted)).toEqual(["much later"]);
    t.wait(-122 * SECOND);
  });

  it("never sends a line they came too late for, however the page asks", async () => {
    const { here } = await setUp();
    const all = [
      await here(),
      await here({ scriptedThrough: 0 }),
      await here({ scriptedThrough: -500 }),
    ];
    for (const chat of all) {
      expect(texts(chat?.scripted)).not.toContain("long gone");
    }
  });

  it("leaves out lines for another condition, and another stream's", async () => {
    const { here } = await setUp();
    const mine = texts((await here())?.scripted);
    expect(mine).not.toContain("only for b");
    expect(mine).not.toContain("in another stream");
  });

  it("leaves out someone they've blocked", async () => {
    const { someone, here } = await setUp();
    expect((await someone.post("/actors/ben/relation", { action: "block" })).status).toBe(200);
    expect(texts((await here())?.scripted)).toEqual(["just after"]);
  });

  it("has what's been said in their world since they last asked", async () => {
    const { versionId, someone, here } = await setUp();
    const context = await someone.context();
    const [stream] = (await t.contentOf(versionId)).filter(
      ({ sourceRef }) => sourceRef === "launch",
    );
    const say = (text: string) =>
      t.db.insert(schema.content).values({
        studyVersionId: versionId,
        worldId: context.worldId,
        authorActorId: context.actorId,
        kind: "chat",
        body: text,
        parentId: stream?.id as string,
        visibleAt: t.now(),
      });
    const first = await here();
    expect(first?.arrived).toEqual([]);
    await say("hello, it's me");
    const second = await here({ arrivedAfter: first?.arrivedAfter });
    expect(second?.arrived).toMatchObject([
      { text: "hello, it's me", at: 720, author: { isViewer: true } },
    ]);
    t.wait(10 * SECOND);
    await say("and again");
    // It looks a few seconds back from where the page had got to, so a line saved a moment late
    // isn't missed. The page drops what it already has, by ID.
    const third = await here({ arrivedAfter: second?.arrivedAfter });
    expect(texts(third?.arrived)).toContain("and again");
    expect(third?.arrived.find(({ text }) => text === "and again")?.at).toBe(730);
    t.wait(10 * SECOND);
    t.wait(-10 * SECOND);
    // A line a model took a while to write carries an earlier moment than when it was saved. It
    // still comes, however far the page says it had got.
    await t.db.insert(schema.content).values({
      studyVersionId: versionId,
      worldId: context.worldId,
      authorActorId: context.actorId,
      kind: "chat",
      body: "written slowly",
      parentId: stream?.id as string,
      visibleAt: new Date(t.now().getTime() - 20_000),
    });
    expect(texts((await here({ arrivedAfter: t.now().toISOString() }))?.arrived)).toContain(
      "written slowly",
    );
    // A reload starts over, with the last 30 seconds' worth of these too.
    expect(texts((await here())?.arrived)).toEqual([
      "written slowly",
      "hello, it's me",
      "and again",
    ]);
    t.wait(60 * SECOND);
    expect((await here())?.arrived).toEqual([]);
    t.wait(-70 * SECOND);
  });

  it("isn't there for a stream that hasn't started, or a channel that's offline", async () => {
    const { here } = await setUp();
    expect(await here({}, "ben")).toBeUndefined();
    t.wait(25);
    expect(await here()).toBeUndefined();
    t.wait(-25);
  });
});

describe("chatting", () => {
  const sent = async (worldId: string) =>
    (await t.db.select().from(schema.events).where(eq(schema.events.worldId, worldId))).filter(
      ({ type, payload }) =>
        type === "content.created" && (payload as { kind?: string }).kind === "chat",
    );

  it("puts their line in chat at once, and records it with how far in the stream was", async () => {
    const { someone, here } = await setUp();
    const context = await someone.context();
    const first = await here();
    const response = await someone.post("/streams/ann/chat", { text: "  hello everyone  " });
    expect(response.status).toBe(200);
    const line = (await response.json()) as Line;
    expect(line).toMatchObject({ text: "hello everyone", at: 720, author: { isViewer: true } });

    const next = await here({ arrivedAfter: first?.arrivedAfter });
    expect(next?.arrived.map(({ id }) => id)).toEqual([line.id]);
    const events = await sent(context.worldId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      payload: { kind: "chat", secondsIn: 720 },
      targetContentId: line.id,
      source: "participant",
    });
  });

  it("is one line and one event when the same request is sent twice", async () => {
    const { someone } = await setUp();
    const context = await someone.context();
    const body = {
      text: "only once",
      clientEventId: crypto.randomUUID(),
      occurredAt: t.now().toISOString(),
    };
    const [first, again] = await Promise.all([
      someone.post("/streams/ann/chat", body),
      someone.post("/streams/ann/chat", body),
    ]);
    const third = await someone.post("/streams/ann/chat", body);
    const ids = await Promise.all(
      [first, again, third].map(async (response) => {
        expect(response.status).toBe(200);
        return ((await response.json()) as Line).id;
      }),
    );
    expect(new Set(ids).size).toBe(1);
    expect(await sent(context.worldId)).toHaveLength(1);
  });

  it("refuses an empty line, and one over 200 characters", async () => {
    const { someone } = await setUp();
    expect((await someone.post("/streams/ann/chat", { text: "   " })).status).toBe(400);
    expect((await someone.post("/streams/ann/chat", { text: "x".repeat(201) })).status).toBe(400);
    expect((await someone.post("/streams/ann/chat", { text: "x".repeat(200) })).status).toBe(200);
  });

  it("takes nothing for a stream that hasn't started, has ended, or isn't there", async () => {
    const { someone } = await setUp();
    const context = await someone.context();
    const early = await someone.post("/streams/ben/chat", { text: "too soon" });
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: "This stream isn't live right now." });
    expect((await someone.post("/streams/nobody/chat", { text: "hello?" })).status).toBe(404);
    t.wait(25);
    expect((await someone.post("/streams/ann/chat", { text: "too late" })).status).toBe(409);
    t.wait(-25);
    expect(await sent(context.worldId)).toEqual([]);
  });
});

describe("hearts", () => {
  const hearts = async (worldId: string) =>
    (await t.db.select().from(schema.events).where(eq(schema.events.worldId, worldId))).filter(
      ({ type }) => type === "stream.hearted",
    );

  it("are recorded each time, with how far in the stream was", async () => {
    const { someone } = await setUp();
    const context = await someone.context();
    const first = await someone.post("/streams/ann/heart");
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ counted: true });
    t.wait(2 * SECOND);
    expect(await (await someone.post("/streams/ann/heart")).json()).toEqual({ counted: true });
    const recorded = await hearts(context.worldId);
    expect(recorded.map(({ payload }) => payload)).toEqual([
      { secondsIn: 720 },
      { secondsIn: 722 },
    ]);
    expect(recorded[0]?.targetContentId).toBeTruthy();
    t.wait(-2 * SECOND);
  });

  it("count once a second at most, however fast they're sent", async () => {
    const { someone } = await setUp();
    const context = await someone.context();
    const answers = [];
    for (let n = 0; n < 5; n++) {
      answers.push(await (await someone.post("/streams/ann/heart")).json());
    }
    expect(answers.filter((answer) => (answer as { counted: boolean }).counted)).toHaveLength(1);
    expect(await hearts(context.worldId)).toHaveLength(1);
  });

  it("aren't taken for a stream that isn't live", async () => {
    const { someone } = await setUp();
    expect((await someone.post("/streams/ben/heart")).status).toBe(409);
    expect((await someone.post("/streams/nobody/heart")).status).toBe(404);
  });
});
