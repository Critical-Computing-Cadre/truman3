import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { exportStudy } from "@truman3/study-export";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** What applies to a seat, and what's only for participants. ADR 111. */

let t: CommonsTest;
const dirs: string[] = [];
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const BEATS = `
beats:
  - { id: thanks, when: { participant: post }, do: { action: comment, actor: ann, on: trigger, text: Thanks for posting } }
  - { id: for-everyone, when: { time: "0:01" }, do: { action: post, actor: ann, text: A note for the whole world } }
`;
const RULES = [
  "id,on,match,action,actor,after,message",
  "sure,both,are you sure,confirm,ann,0:00,Do you really want to post that?",
  "gone,both,forbidden word,remove,ann,0:00,That breaks the rules here.",
  "",
].join("\n");

async function setUp() {
  const lab = await t.lab({
    beats: BEATS,
    extra:
      "platform: { style: text, features: { flagging: true, autoRules: true, removal: true } }",
    files: { "auto-rules.csv": RULES },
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
  const seat = (await (
    await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" })
  ).json()) as { id: string; pseudonym: string };
  let n = 0;
  const act = (action: string, input: object) =>
    call("POST", `/seats/${seat.id}/act`, { action, input, clientId: `client-rules-${n++}` });
  const seen = async () => {
    await someone.get("/me");
    return JSON.stringify(await (await someone.feed()).json());
  };
  return { lab, call, worldId: world.id, someone, seat, act, seen };
}

describe("the world's rules, for a seat", () => {
  it("stops a post that a rule asks about, with the rule's message, and posts nothing", async () => {
    const { act, seen } = await setUp();
    const response = await act("post", { text: "are you sure about this" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "rule",
      message: "Do you really want to post that?",
    });
    expect(await seen()).not.toContain("are you sure about this");
  });

  it("takes down a post that breaks a rule, as it would a participant's", async () => {
    const { act, seen, worldId } = await setUp();
    expect((await act("post", { text: "a forbidden word here" })).status).toBe(200);
    expect(await seen()).not.toContain("a forbidden word here");
    const fired = await t.db
      .select()
      .from(schema.events)
      .where(
        and(eq(schema.events.worldId, worldId), eq(schema.events.type, "moderation.rule_fired")),
      );
    expect(fired).toHaveLength(1);
  });
});

describe("what the study does to each participant", () => {
  it("doesn't happen for a seat: no beat for its post, though the world's timed beat still runs", async () => {
    const { act, someone, seen, worldId } = await setUp();
    expect((await act("post", { text: "a seat's post" })).status).toBe(200);
    expect((await someone.post("a person's post")).status).toBe(200);
    t.wait(1);
    const feed = await seen();
    t.wait(-1);
    expect(feed).toContain("A note for the whole world");
    expect(feed.split("Thanks for posting").length - 1).toBe(1);
    const runs = await t.db
      .select({ beat: schema.beatRuns.beat, forActorId: schema.beatRuns.forActorId })
      .from(schema.beatRuns)
      .where(eq(schema.beatRuns.worldId, worldId));
    expect(runs.filter(({ beat }) => beat === "thanks")).toHaveLength(1);
  });

  it("schedules no moderator's answer for a seat's flag", async () => {
    const { act, someone, worldId } = await setUp();
    const { id } = (await (await someone.post("flag me")).json()) as { id: string };
    expect((await act("flag", { on: id })).status).toBe(200);
    const scheduled = await t.db
      .select()
      .from(schema.events)
      .where(and(eq(schema.events.worldId, worldId), eq(schema.events.type, "reaction.scheduled")));
    expect(scheduled).toEqual([]);
  });
});

describe("a seat, for the researcher", () => {
  it("is marked as an outside account on the Monitor's list, and its post can be removed", async () => {
    const { lab, act, seen, someone } = await setUp();
    const { result } = (await (await act("post", { text: "take me down" })).json()) as {
      result: { id: string };
    };
    await someone.post("mine stays");
    const list = (await (await lab.admin("GET", `/admin/studies/${lab.studyId}/live`)).json()) as {
      content: { id: string; author: string; outside: boolean }[];
    };
    expect(list.content.find(({ id }) => id === result.id)).toMatchObject({
      author: "helper",
      outside: true,
    });
    expect(list.content.filter(({ outside }) => !outside)).toHaveLength(1);

    const removed = await lab.admin(
      "POST",
      `/admin/studies/${lab.studyId}/live/${result.id}/remove`,
      { reason: "Not for here" },
    );
    expect(removed.status).toBe(200);
    expect(await seen()).not.toContain("take me down");
  });

  it("can be removed by a researcher, and not by an agent's token", async () => {
    const { lab, call, seat, worldId } = await setUp();
    const listed = (await (
      await lab.admin("GET", `/admin/studies/${lab.studyId}/seats`)
    ).json()) as { seats: { id: string; username: string; worldId: string; kind: string }[] };
    expect(listed.seats).toMatchObject([
      { id: seat.id, username: "helper", worldId, kind: "resident", paused: false },
    ]);

    const token = (await (await lab.admin("POST", "/admin/tokens", { name: "agent" })).json()) as {
      token: string;
    };
    const asAgent = await t.json("DELETE", `/admin/studies/${lab.studyId}/seats/${seat.id}`, {
      authorization: `Bearer ${token.token}`,
    });
    expect(asAgent.status).toBe(403);

    const other = await t.lab();
    expect(
      (await other.admin("DELETE", `/admin/studies/${lab.studyId}/seats/${seat.id}`)).status,
    ).toBe(404);
    expect(
      (await lab.admin("DELETE", `/admin/studies/${lab.studyId}/seats/${seat.id}`)).status,
    ).toBe(200);
    expect((await call("POST", `/seats/${seat.id}/pause`)).status).toBe(404);
  });

  it("is in the export as an outside account's content, and nowhere as a participant", async () => {
    const { lab, act, someone } = await setUp();
    await act("post", { text: "from the seat" });
    await someone.post("from a person");
    const folder = mkdtempSync(path.join(tmpdir(), "truman-seat-export-"));
    dirs.push(folder);
    await exportStudy(t.db, lab.slug, folder);
    const csv = (name: string) => readFileSync(path.join(folder, name), "utf8").trim().split("\n");
    const content = csv("content.csv");
    const header = (content[0] as string).split(",");
    const origin = header.indexOf("origin");
    const participant = header.indexOf("participant_id");
    const seatRow = (content.find((row) => row.includes("from the seat")) as string).split(",");
    const personRow = (content.find((row) => row.includes("from a person")) as string).split(",");
    expect(seatRow[origin]).toBe("outside");
    expect(seatRow[participant]).toBe("");
    expect(personRow[origin]).toBe("world");
    expect(personRow[participant]).not.toBe("");
    expect(csv("participants.csv")).toHaveLength(2);
  });
});
