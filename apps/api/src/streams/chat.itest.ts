import { schema } from "@truman3/db";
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
    const fourth = await here({ arrivedAfter: third?.arrivedAfter });
    t.wait(10 * SECOND);
    expect(texts((await here({ arrivedAfter: fourth?.arrivedAfter }))?.arrived)).toEqual([]);
    t.wait(-20 * SECOND);
    // A reload starts over, with the last 30 seconds' worth of these too.
    expect(texts((await here())?.arrived)).toEqual(["hello, it's me", "and again"]);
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
