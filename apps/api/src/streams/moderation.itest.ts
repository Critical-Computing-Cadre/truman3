import { schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** Moderation in a stream's chat: removing a line, timeouts, pins, and slow mode (ADR 114). */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

const SECOND = 1 / 60;

// They arrive 720 seconds into the launch stream.
const CHAT = [
  "id,stream,actor,seconds,text",
  "rules,launch,ann,30,Be kind in chat,",
  "rude,launch,ben,710,something rude",
  "bens-earlier,launch,ben,712,ben before his timeout",
  "bens-during,launch,ben,735,ben during his timeout",
  "bens-after,launch,ben,775,ben after his timeout",
  "",
].join("\n");

const beats = (...lines: string[]) =>
  lines.length === 0 ? "beats: []\n" : `beats:\n${lines.map((line) => `  - ${line}`).join("\n")}\n`;
const PIN =
  "{ id: pin, when: { stream: launch, seconds: 60 }, do: { action: pin, actor: ann, on: { post: rules } } }";
const SLOW =
  "{ id: slow, when: { stream: launch, seconds: 300 }, do: { action: slow, actor: ann, on: trigger, every: 20 } }";
const REMOVE =
  "{ id: remove, when: { stream: launch, seconds: 715 }, do: { action: remove, actor: ann, on: { post: rude }, reason: Rude } }";
const TIMEOUT_BEN =
  "{ id: ben-out, when: { stream: launch, seconds: 730 }, do: { action: timeout, actor: ann, who: ben, for: 30 } }";
const TIMEOUT_THEM =
  "{ id: out, when: { participant: chat, nth: 1 }, do: { action: timeout, actor: ann, who: participant, for: 40, reason: Calm down } }";

const REMOVAL = "{ removal: true }";

interface Line {
  id: string;
  at: number;
  text: string;
  removed?: boolean;
  removedAt?: number;
  author: { username: string };
}
interface Chat {
  scripted: Line[];
  arrived: Line[];
  scriptedThrough: number;
  moderation: {
    removed: string[];
    timeouts: { username: string; from: number; until: number }[];
    pinned: Line | null;
    slowSeconds: number;
    wait: { seconds: number; why: "timeout" | "slow"; reason?: string } | null;
  };
}

async function setUp(beatsYaml: string, features = REMOVAL) {
  const { slug, versionId } = await t.study({ chat: CHAT, beats: beatsYaml, features });
  const someone = await t.person(slug);
  const context = await someone.context();
  const here = async (body: object = {}) =>
    ((await (await someone.post("/streams/ann/here", body)).json()) as { chat: Chat }).chat;
  const say = (text: string) => someone.post("/streams/ann/chat", { text });
  const notes = () =>
    t.db
      .select()
      .from(schema.notifications)
      .where(eq(schema.notifications.worldId, context.worldId));
  const runs = () =>
    t.db.select().from(schema.beatRuns).where(eq(schema.beatRuns.worldId, context.worldId));
  const lineId = async (ref: string) =>
    (await t.contentOf(versionId)).find(({ sourceRef }) => sourceRef === ref)?.id as string;
  const events = (type: string) =>
    t.db
      .select()
      .from(schema.events)
      .where(and(eq(schema.events.worldId, context.worldId), eq(schema.events.type, type)));
  return { versionId, someone, context, here, say, notes, runs, lineId, events };
}

describe("carrying out moderation in chat", () => {
  it("leaves a row for a pin, slow mode, a removal and a timeout", async () => {
    const { here, notes, lineId, context } = await setUp(beats(PIN, SLOW, REMOVE, TIMEOUT_THEM));
    await here();
    const rows = await notes();
    const by = (type: string) => rows.find((row) => row.type === type);
    expect(by("pin")).toMatchObject({ targetContentId: await lineId("rules"), amountMs: null });
    expect(by("slow")).toMatchObject({ targetContentId: await lineId("launch"), amountMs: 20_000 });
    expect(by("remove")).toMatchObject({ targetContentId: await lineId("rude"), reason: "Rude" });
    expect(by("timeout")).toBeUndefined();
    // When each was due is by the stream's clock, not when they arrived.
    expect(by("pin")?.dueAt.getTime()).toBe(t.now().getTime() - (720 - 60) * 1000);
    expect(context.actorId).toBeTruthy();
  });

  it("times out the participant when a beat says to, for as long as it says", async () => {
    const { here, say, notes, context } = await setUp(beats(TIMEOUT_THEM));
    await here();
    await say("one");
    await say("two");
    await here();
    const [row] = (await notes()).filter(({ type }) => type === "timeout");
    expect(row).toMatchObject({
      recipientActorId: context.actorId,
      targetActorId: context.actorId,
      amountMs: 40_000,
      reason: "Calm down",
    });
  });

  it("skips a pin or slow mode aimed at the wrong kind of thing, and says why", async () => {
    const { here, runs } = await setUp(
      beats(
        "{ id: bad-pin, when: { stream: launch, seconds: 60 }, do: { action: pin, actor: ann, on: trigger } }",
      ),
    );
    await here();
    expect((await runs()).find(({ beat }) => beat === "bad-pin")).toMatchObject({
      status: "skipped",
      reason: "a pin is of a line in a stream's chat",
    });
  });
});

describe("what's in force, for the page", () => {
  it("has a pin, slow mode and a removal from before they arrived, on the first ask", async () => {
    const { here, lineId } = await setUp(beats(PIN, SLOW, REMOVE));
    const chat = await here();
    expect(chat.moderation.pinned).toMatchObject({
      text: "Be kind in chat",
      author: { username: "ann" },
    });
    expect(chat.moderation.slowSeconds).toBe(20);
    expect(chat.moderation.removed).toEqual([await lineId("rude")]);
    expect(chat.moderation.wait).toBeNull();
    // The removed line holds its place, without its words.
    const rude = chat.scripted.find(({ id }) => chat.moderation.removed.includes(id));
    expect(rude).toMatchObject({ text: "", removed: true, at: 710 });
    expect(JSON.stringify(chat)).not.toContain("something rude");
  });

  it("has nothing in force on a stream no one has moderated", async () => {
    const { here } = await setUp(beats());
    expect((await here()).moderation).toEqual({
      removed: [],
      timeouts: [],
      pinned: null,
      slowSeconds: 0,
      wait: null,
    });
  });

  it("clears a timed-out cast member's lines, and leaves out theirs due during it", async () => {
    const { here } = await setUp(beats(TIMEOUT_BEN));
    const before = await here();
    expect(before.moderation.timeouts).toEqual([]);
    expect(before.scripted.map(({ text }) => text)).toContain("ben during his timeout");
    t.wait(15 * SECOND);
    // 735 seconds in: the timeout began at 730 and runs to 760.
    const during = await here();
    expect(during.moderation.timeouts).toEqual([{ username: "ben", from: 730, until: 760 }]);
    const texts = during.scripted.map(({ text }) => text);
    expect(texts).not.toContain("ben during his timeout");
    expect(texts).toContain("ben after his timeout");
    expect(during.scripted.find(({ at }) => at === 712)).toMatchObject({ text: "", removed: true });
    t.wait(-15 * SECOND);
  });

  it("doesn't pin a line that's for another condition", async () => {
    const { slug } = await t.study({
      arms: "[{ key: a }, { key: b }]",
      chat: ["id,stream,actor,seconds,text,condition", "for-b,launch,ann,30,Only for b,b", ""].join(
        "\n",
      ),
      beats: beats(
        "{ id: pin, when: { stream: launch, seconds: 60 }, do: { action: pin, actor: ann, on: { post: for-b } } }",
      ),
    });
    // Someone in each condition, however many it takes to get one of each.
    const seen = new Set<string>();
    for (let tries = 0; tries < 40 && seen.size < 2; tries++) {
      const someone = await t.person(slug);
      const { conditionKey } = await someone.context();
      if (seen.has(conditionKey)) {
        continue;
      }
      seen.add(conditionKey);
      const { chat } = (await (await someone.post("/streams/ann/here")).json()) as { chat: Chat };
      if (conditionKey === "b") {
        expect(chat.moderation.pinned?.text).toBe("Only for b");
      } else {
        expect(chat.moderation.pinned).toBeNull();
        expect(JSON.stringify(chat)).not.toContain("Only for b");
      }
    }
    expect(seen.size).toBe(2);
  });

  it("follows a pin that ends, a newer pin, and slow mode turned off", async () => {
    const { here } = await setUp(
      beats(
        "{ id: p1, when: { stream: launch, seconds: 700 }, do: { action: pin, actor: ann, on: { post: rules }, for: 30 } }",
        "{ id: p2, when: { stream: launch, seconds: 745 }, do: { action: pin, actor: ann, on: { post: bens-earlier } } }",
        SLOW,
        "{ id: fast, when: { stream: launch, seconds: 740 }, do: { action: slow, actor: ann, on: { post: launch }, every: 0 } }",
      ),
    );
    expect((await here()).moderation).toMatchObject({
      pinned: { text: "Be kind in chat" },
      slowSeconds: 20,
    });
    t.wait(15 * SECOND);
    expect((await here()).moderation).toMatchObject({ pinned: null, slowSeconds: 20 });
    t.wait(15 * SECOND);
    expect((await here()).moderation).toMatchObject({
      pinned: { text: "ben before his timeout" },
      slowSeconds: 0,
    });
    t.wait(-30 * SECOND);
  });
});

describe("a line chat.csv removes on a timer", () => {
  const TIMED = [
    "id,stream,actor,seconds,text,removed_at",
    "gone,launch,ben,705,already removed,715",
    "going,launch,ben,710,removed soon,730",
    "",
  ].join("\n");

  it("is sent without its words once that's passed, and with its time before", async () => {
    const { slug } = await t.study({ chat: TIMED });
    const someone = await t.person(slug);
    const here = async () =>
      ((await (await someone.post("/streams/ann/here")).json()) as { chat: Chat }).chat;
    const first = await here();
    expect(
      first.scripted.map(({ text, removed, removedAt }) => ({ text, removed, removedAt })),
    ).toEqual([
      { text: "", removed: true, removedAt: 715 },
      { text: "removed soon", removed: undefined, removedAt: 730 },
    ]);
    t.wait(15 * SECOND);
    expect((await here()).scripted.map(({ text }) => text)).toEqual(["", ""]);
    t.wait(-15 * SECOND);
  });
});

describe("the participant chatting under moderation", () => {
  it("is refused during a timeout, with how long is left, and nothing is saved", async () => {
    const { here, say, events, context } = await setUp(beats(TIMEOUT_THEM));
    await here();
    await say("one");
    await say("two");
    const chat = await here();
    expect(chat.moderation.wait).toEqual({ seconds: 40, why: "timeout", reason: "Calm down" });
    t.wait(10 * SECOND);
    const refused = await say("three");
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ why: "timeout", secondsLeft: 30 });
    const mine = await t.db
      .select({ body: schema.content.body })
      .from(schema.content)
      .where(and(eq(schema.content.worldId, context.worldId), eq(schema.content.kind, "chat")));
    expect(mine.map(({ body }) => body).sort()).toEqual(["one", "two"]);
    expect((await events("stream.chat_refused")).map(({ payload }) => payload)).toEqual([
      { secondsIn: 730, why: "timeout", secondsLeft: 30 },
    ]);
    // When it's over they can chat again.
    t.wait(31 * SECOND);
    expect((await here()).moderation.wait).toBeNull();
    expect((await say("four")).status).toBe(200);
    t.wait(-41 * SECOND);
  });

  it("is held to slow mode's gap, and a retry of an accepted line still gets that line", async () => {
    const { here, say, someone } = await setUp(beats(SLOW));
    await here();
    const retried = crypto.randomUUID();
    const sent = await someone.post("/streams/ann/chat", {
      text: "first",
      clientEventId: retried,
    });
    expect(sent.status).toBe(200);
    const first = (await sent.json()) as Line;
    expect((await here()).moderation.wait).toEqual({ seconds: 20, why: "slow" });
    t.wait(5 * SECOND);
    const tooSoon = await say("second");
    expect(tooSoon.status).toBe(429);
    expect(await tooSoon.json()).toMatchObject({ why: "slow", secondsLeft: 15 });
    const again = await someone.post("/streams/ann/chat", {
      text: "first",
      clientEventId: retried,
    });
    expect(again.status).toBe(200);
    expect(((await again.json()) as Line).id).toBe(first.id);
    t.wait(15 * SECOND);
    expect((await say("second")).status).toBe(200);
    t.wait(-20 * SECOND);
  });

  it("takes a refused request sent again once the wait is over", async () => {
    const { here, say, someone } = await setUp(beats(SLOW));
    await here();
    await say("first");
    const clientEventId = crypto.randomUUID();
    const send = () => someone.post("/streams/ann/chat", { text: "second", clientEventId });
    expect((await send()).status).toBe(429);
    t.wait(21 * SECOND);
    const taken = await send();
    expect(taken.status).toBe(200);
    expect(((await taken.json()) as Line).text).toBe("second");
    t.wait(-21 * SECOND);
  });

  it("lets only one of two lines sent at once through slow mode", async () => {
    const { here, say } = await setUp(beats(SLOW));
    await here();
    const both = await Promise.all([say("a"), say("b")]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 429]);
  });
});

describe("the Notifications page", () => {
  it("has nothing about chat's moderation, and no count of it", async () => {
    const { here, say, someone } = await setUp(
      beats(
        PIN,
        SLOW,
        TIMEOUT_THEM,
        "{ id: gone, when: { participant: chat, nth: 0 }, do: { action: remove, actor: ann, on: trigger } }",
      ),
    );
    await here();
    await say("one");
    await here();
    t.wait(21 * SECOND);
    await say("two");
    const chat = await here();
    expect(chat.moderation.removed).toHaveLength(1);
    expect(chat.moderation.wait?.why).toBe("timeout");
    const list = await someone.get<{ notifications: unknown[] }>("/notifications");
    expect(list.notifications).toEqual([]);
    const me = await someone.get<{ unreadNotifications?: number }>("/me");
    expect(me.unreadNotifications ?? 0).toBe(0);
    t.wait(-21 * SECOND);
  });
});
