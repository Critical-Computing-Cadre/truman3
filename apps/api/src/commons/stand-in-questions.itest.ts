import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { exportStudy } from "@truman3/study-export";
import { parse } from "csv-parse/sync";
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
  return { lab, call, world, ann, bea, resident, move, asksOf };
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

  it("never asks a resumed stand-in what came due while it was paused", async () => {
    const { call, ann, move, asksOf } = await setUp();
    await body(await call("POST", `/seats/${ann.id}/pause`));
    await move(25);
    await body(await call("POST", `/seats/${ann.id}/resume`));
    await move(49);
    expect(await asksOf(ann)).toEqual(["day-2"]);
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

describe("answering", () => {
  type Question = { id: string; questions: { id: string }[] };
  const look = async (call: Awaited<ReturnType<typeof setUp>>["call"], seat: Seat) =>
    (
      await body<{ result: { questions: Question[] } }>(
        await call("POST", `/seats/${seat.id}/look`, { action: "read_questions", input: {} }),
      )
    ).result.questions;

  it("lets a stand-in read and answer its question, with its answers in the record", async () => {
    const { call, world, ann, move } = await setUp();
    await move(25);
    const [question] = await look(call, ann);
    expect(question?.questions.map(({ id }) => id)).toEqual(["norm"]);

    const answered = await call("POST", `/seats/${ann.id}/act`, {
      action: "answer_question",
      input: { question: question?.id, answers: { norm: 3 } },
      clientId: "client-standin-answer-1",
    });
    expect(answered.status).toBe(200);
    expect(await look(call, ann)).toEqual([]);

    const { events } = await body<{
      events: {
        action: string;
        class: string;
        actor: { kind: string };
        payload: Record<string, unknown>;
      }[];
    }>(await call("GET", `/worlds/${world.id}/record?limit=500`));
    const event = events.find(({ action }) => action === "question.answered");
    expect(event).toMatchObject({ class: "answer", actor: { kind: "stand-in" } });
    expect(event?.payload.answers).toEqual({ norm: 3 });
  });

  it("refuses answering another stand-in's question", async () => {
    const { call, ann, bea, move } = await setUp();
    await move(25);
    const [theirs] = await look(call, bea);
    const answered = await call("POST", `/seats/${ann.id}/act`, {
      action: "answer_question",
      input: { question: theirs?.id, answers: { norm: 1 } },
      clientId: "client-standin-answer-2",
    });
    // The act route says "invalid" for anything the site can't find for this seat (ADR 111).
    expect(answered.status).toBe(422);
    expect(((await answered.json()) as { error: string }).error).toBe("invalid");
  });
});

describe("in the export", () => {
  it("names the stand-in that answered in answers.csv", async () => {
    const { lab, call, ann, move } = await setUp();
    await move(25);
    const [question] = (
      await body<{ result: { questions: { id: string }[] } }>(
        await call("POST", `/seats/${ann.id}/look`, { action: "read_questions", input: {} }),
      )
    ).result.questions;
    await body(
      await call("POST", `/seats/${ann.id}/act`, {
        action: "answer_question",
        input: { question: question?.id, answers: { norm: 4 } },
        clientId: "client-standin-export-1",
      }),
    );
    const folder = mkdtempSync(path.join(tmpdir(), "truman-standin-export-"));
    await exportStudy(t.db, lab.slug, folder);
    const rows = parse(readFileSync(path.join(folder, "answers.csv"), "utf8"), {
      columns: true,
    }) as Record<string, string>[];
    rmSync(folder, { recursive: true, force: true });
    const answered = rows.find(({ status }) => status === "answered");
    expect(answered).toMatchObject({ seat: "ann-standin", participant_id: "", answer: "4" });
  });
});

describe("in a world on the real time", () => {
  it("asks participants as before, and never a resident", async () => {
    const plain = await createCommonsTest();
    try {
      const lab = await plain.lab({ beats: BEATS, days: 6 });
      const call = plain.commons((await lab.grant()).token);
      await lab.launch();
      const world = await body<World>(await call("POST", "/worlds", plain.newWorld(lab.slug)));
      const resident = await body<Seat>(
        await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
      );
      const link = await body<{ url: string }>(
        await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" }),
      );
      const someone = await plain.person(
        lab.slug,
        new URL(link.url).searchParams.get("w") as string,
      );
      plain.setNow(new Date(plain.now().getTime() + 25 * HOUR));
      const { questions } = await someone.get<{ questions: { id: string }[] }>("/questions");
      expect(questions).toHaveLength(1);
      const toResident = await plain.db
        .select()
        .from(schema.beatAsks)
        .where(eq(schema.beatAsks.recipientActorId, resident.pseudonym));
      expect(toResident).toEqual([]);
    } finally {
      await plain.destroy();
    }
  });
});
