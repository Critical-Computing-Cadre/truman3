import { schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/**
 * Stand-ins are asked a study's questions in a simulated world, and answer them (ADR 121), so a
 * measure taken by asking is taken the same way for stand-ins as for participants.
 */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest({ simulation: true });
});
afterAll(async () => {
  await t.destroy();
});

const HOUR = 3_600_000;
const DAILY = [1, 2, 3, 4, 5]
  .map(
    (day) =>
      `  - { id: day-${day}, per: participant, when: { time: "${day * 24}:00" }, do: { action: ask, questions: [{ id: norm, text: How many here object?, type: scale }] } }`,
  )
  .join("\n");
const BEATS = `
beats:
${DAILY}
  - { id: after-posting, when: { participant: post }, do: { action: ask, questions: [{ id: why, text: Why did you post?, type: text }] } }
`;

type World = { id: string; opensAt: string };
type Seat = { id: string; pseudonym: string };

const body = async <T>(response: Response) => {
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};
const hoursAfter = (time: string, hours: number) =>
  new Date(Date.parse(time) + hours * HOUR).toISOString();

/** A five-day simulated world with two stand-ins and a resident. */
async function setUp() {
  const lab = await t.lab({ beats: BEATS, days: 6 });
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const asked = t.newWorld(lab.slug, { simulated: true }, 24 * 365);
  const world = await body<World>(
    await call("POST", "/worlds", {
      ...asked,
      closesAt: hoursAfter(asked.opensAt, 130),
    }),
  );
  const seat = async (username: string, kind: string) =>
    body<Seat>(await call("POST", `/worlds/${world.id}/seats`, { username, kind }));
  const ann = await seat("ann-standin", "stand-in");
  const bea = await seat("bea-standin", "stand-in");
  const resident = await seat("helper", "resident");
  const move = async (hours: number) =>
    body(await call("POST", `/worlds/${world.id}/clock`, { to: hoursAfter(world.opensAt, hours) }));
  const asksOf = async (who: Seat) =>
    (
      await t.db
        .select({ beat: schema.beatAsks.beat })
        .from(schema.beatAsks)
        .where(
          and(
            eq(schema.beatAsks.worldId, world.id),
            eq(schema.beatAsks.recipientActorId, who.pseudonym),
          ),
        )
    )
      .map(({ beat }) => beat)
      .sort();
  return { call, world, ann, bea, resident, move, asksOf };
}

describe("asking stand-ins", () => {
  it("asks each stand-in the daily question once a day, and never a resident", async () => {
    const { ann, bea, resident, move, asksOf } = await setUp();
    await move(121);
    const days = ["day-1", "day-2", "day-3", "day-4", "day-5"];
    expect(await asksOf(ann)).toEqual(days);
    expect(await asksOf(bea)).toEqual(days);
    expect(await asksOf(resident)).toEqual([]);
  });

  it("asks once, however the clock gets past a question's time", async () => {
    const { ann, move, asksOf } = await setUp();
    await move(25);
    await move(26);
    expect(await asksOf(ann)).toEqual(["day-1"]);
  });

  it("doesn't ask a stand-in that's paused or removed when its question comes due", async () => {
    const { call, ann, bea, move, asksOf } = await setUp();
    await body(await call("POST", `/seats/${ann.id}/pause`));
    await body(await call("DELETE", `/seats/${bea.id}`));
    await move(25);
    expect(await asksOf(ann)).toEqual([]);
    expect(await asksOf(bea)).toEqual([]);
  });

  it("asks a stand-in what follows something it did", async () => {
    const { call, ann, move, asksOf } = await setUp();
    await move(1);
    await body(
      await call("POST", `/seats/${ann.id}/act`, {
        action: "post",
        input: { text: "hello" },
        clientId: "client-standin-post-1",
      }),
    );
    await move(2);
    expect(await asksOf(ann)).toEqual(["after-posting"]);
  });
});
