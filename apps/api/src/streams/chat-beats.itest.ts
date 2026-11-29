import { schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** The cast in a stream's chat: answering the participant, and speaking at a moment in the stream. */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

const SECOND = 1 / 60;

const BEATS = `
beats:
  - { id: greet, when: { participant: chat, nth: 0 }, do: { action: comment, actor: ben, on: trigger, text: Welcome to chat! } }
  - { id: again-on-soon, when: { participant: chat, nth: 1, stream: soon }, do: { action: comment, actor: ben, on: trigger, text: You again } }
  - { id: at-730, when: { stream: launch, seconds: 730 }, do: { action: comment, actor: ann, on: trigger, text: Ten seconds since you came } }
  - { id: at-100, when: { stream: launch, seconds: 100 }, do: { action: comment, actor: ann, on: trigger, text: Said long ago } }
`;

interface Line {
  id: string;
  at: number;
  text: string;
  author: { username: string };
}
interface Chat {
  scripted: Line[];
  arrived: Line[];
  scriptedThrough: number;
  arrivedAfter: string;
}

async function setUp() {
  const { slug, versionId } = await t.study({ beats: BEATS });
  const someone = await t.person(slug);
  const context = await someone.context();
  const seen = new Map<string, Line>();
  let last: Chat | undefined;
  /** Asks as the page does, and keeps what's arrived so far, once each. */
  const here = async (channel = "ann") => {
    const response = await someone.post(`/streams/${channel}/here`, {
      ...(last ? { scriptedThrough: last.scriptedThrough, arrivedAfter: last.arrivedAfter } : {}),
    });
    last = ((await response.json()) as { chat?: Chat }).chat;
    for (const line of last?.arrived ?? []) {
      seen.set(line.id, line);
    }
    return [...seen.values()];
  };
  const say = (text: string, channel = "ann") => someone.post(`/streams/${channel}/chat`, { text });
  const runs = () =>
    t.db.select().from(schema.beatRuns).where(eq(schema.beatRuns.worldId, context.worldId));
  return { versionId, someone, context, here, say, runs, forget: () => (last = undefined) };
}

const texts = (lines: Line[]) => lines.map(({ text }) => text);

describe("the cast answering in chat", () => {
  it("answers their first line the next time the page asks, as a line in the same chat", async () => {
    const { versionId, context, here, say, runs } = await setUp();
    await here();
    expect((await say("hi all")).status).toBe(200);
    const after = await here();
    expect(texts(after)).toEqual(["hi all", "Welcome to chat!"]);
    expect(after[1]?.author.username).toBe("ben");

    const [stream] = (await t.contentOf(versionId)).filter(
      ({ sourceRef }) => sourceRef === "launch",
    );
    const [answer] = await t.db
      .select()
      .from(schema.content)
      .where(
        and(
          eq(schema.content.worldId, context.worldId),
          eq(schema.content.body, "Welcome to chat!"),
        ),
      );
    expect(answer).toMatchObject({ kind: "chat", parentId: stream?.id });
    expect((await runs()).find(({ beat }) => beat === "greet")).toMatchObject({
      status: "fired",
      contentId: answer?.id,
    });

    // Only their first line.
    await say("and another thing");
    expect(texts(await here()).filter((text) => text === "Welcome to chat!")).toHaveLength(1);
  });

  it("counts their lines on the stream a beat names, not anywhere", async () => {
    const { here, say, forget } = await setUp();
    await here();
    await say("one on ann's");
    await say("two on ann's");
    expect(texts(await here())).not.toContain("You again");

    // Ben's stream starts four minutes after they arrive.
    t.wait(5);
    forget();
    await here("ben");
    await say("one on ben's", "ben");
    expect(texts(await here("ben"))).not.toContain("You again");
    await say("two on ben's", "ben");
    expect(texts(await here("ben"))).toContain("You again");
    t.wait(-5);
  });

  it("takes its place when it arrives, if the page was away, and the record keeps when it was due", async () => {
    const { here, say, runs } = await setUp();
    await here();
    const said = t.now();
    await say("anyone there?");
    t.wait(20 * SECOND);
    const after = await here();
    const answer = after.find(({ text }) => text === "Welcome to chat!");
    // To the second: it's stamped as it's made, a few thousandths later.
    expect(Math.floor(answer?.at ?? 0)).toBe(740);
    expect((await runs()).find(({ beat }) => beat === "greet")?.dueAt).toEqual(said);
    t.wait(-20 * SECOND);
  });
});

describe("an answer to the participant, after the page was away a while", () => {
  it("still shows, when they come back, at the moment it arrives", async () => {
    const { here, say } = await setUp();
    await here();
    await say("anyone there?");
    t.wait(45 * SECOND);
    const after = await here();
    const answer = after.find(({ text }) => text === "Welcome to chat!");
    expect(Math.floor(answer?.at ?? 0)).toBe(765);
    t.wait(-45 * SECOND);
  });
});

describe("the cast speaking at a moment in the stream", () => {
  it("says its line when the stream gets there, once, and not before", async () => {
    const { here, runs } = await setUp();
    expect(texts(await here())).toEqual([]);
    t.wait(8 * SECOND);
    expect(texts(await here())).toEqual([]);
    t.wait(2 * SECOND);
    const after = await here();
    expect(texts(after)).toEqual(["Ten seconds since you came"]);
    expect(after[0]?.author.username).toBe("ann");
    expect(Math.floor(after[0]?.at ?? 0)).toBe(730);
    t.wait(4 * SECOND);
    expect(texts(await here())).toEqual(["Ten seconds since you came"]);
    expect((await runs()).filter(({ beat }) => beat === "at-730")).toHaveLength(1);
    t.wait(-14 * SECOND);
  });

  it("doesn't show a line that was said before they arrived", async () => {
    const { here, runs, forget } = await setUp();
    await here();
    t.wait(10 * SECOND);
    expect(texts(await here())).not.toContain("Said long ago");
    forget();
    expect(texts(await here())).not.toContain("Said long ago");
    // It still happened in this world, back when it was due.
    expect((await runs()).find(({ beat }) => beat === "at-100")?.status).toBe("fired");
    t.wait(-10 * SECOND);
  });
});
