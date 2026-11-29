import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { exportStudy } from "@truman3/study-export";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** The record of being on a stream, kept by the server from the page saying it's there. ADR 112. */

let t: StreamsTest;
const dirs: string[] = [];
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const SECOND = 1 / 60;

async function setUp() {
  const { slug, versionId } = await t.study();
  const someone = await t.person(slug);
  const context = await someone.context();
  const here = (channel = "ann") => someone.post(`/streams/${channel}/here`);
  const spells = () =>
    t.db
      .select()
      .from(schema.streamSpells)
      .where(eq(schema.streamSpells.actorId, context.actorId))
      .orderBy(asc(schema.streamSpells.joinedAt));
  const joins = () =>
    t.db
      .select()
      .from(schema.events)
      .where(
        and(eq(schema.events.worldId, context.worldId), eq(schema.events.type, "stream.joined")),
      );
  return { slug, versionId, someone, context, here, spells, joins };
}

describe("being on a stream", () => {
  it("is one spell while the page keeps saying it's there, from where the stream was when they joined", async () => {
    const { here, spells, joins } = await setUp();
    const start = t.now();
    const first = await here();
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      username: "ann",
      stream: { status: "live", secondsIn: 720 },
    });
    for (let n = 0; n < 4; n++) {
      t.wait(5 * SECOND);
      await here();
    }
    const found = await spells();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      visit: 1,
      joinedAt: start,
      joinedSecondsIn: 720,
      lastSeenAt: t.now(),
      lastSecondsIn: 740,
    });
    const events = await joins();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      payload: { secondsIn: 720, visit: 1 },
      targetContentId: found[0]?.contentId,
      source: "participant",
    });
    t.wait(-20 * SECOND);
  });

  it("is a new spell after they've been away from it, even for under a minute", async () => {
    const { here, spells, joins } = await setUp();
    await here();
    t.wait(5 * SECOND);
    await here();
    t.wait(20 * SECOND);
    await here();
    const found = await spells();
    expect(
      found.map(({ joinedSecondsIn, lastSecondsIn }) => [joinedSecondsIn, lastSecondsIn]),
    ).toEqual([
      [720, 725],
      [745, 745],
    ]);
    expect(await joins()).toHaveLength(2);
    t.wait(-25 * SECOND);
  });

  it("is kept for each stream, when they move between channels", async () => {
    const { here, spells } = await setUp();
    await here("ann");
    t.wait(5);
    await here("ben");
    t.wait(5 * SECOND);
    await here("ben");
    const found = await spells();
    expect(found).toHaveLength(2);
    expect(found[1]).toMatchObject({ joinedSecondsIn: 60, lastSecondsIn: 65 });
    t.wait(-5 - 5 * SECOND);
  });

  it("isn't written for a stream that hasn't started, or is over", async () => {
    const { here, spells } = await setUp();
    const early = await here("ben");
    expect(await early.json()).toMatchObject({ stream: { status: "upcoming" } });
    expect(await spells()).toEqual([]);
    // Still the same visit, and past the end of Ann's stream.
    t.wait(25);
    const over = await here("ann");
    expect(over.status).toBe(200);
    expect(await over.json()).not.toHaveProperty("stream");
    expect(await spells()).toEqual([]);
    t.wait(-25);
  });

  it("needs a participant, and a channel that's there", async () => {
    const { someone } = await setUp();
    expect((await someone.post("/streams/nobody/here")).status).toBe(404);
    expect(
      (
        await t.app.request("/streams/ann/here", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            clientEventId: crypto.randomUUID(),
            occurredAt: t.now().toISOString(),
          }),
        })
      ).status,
    ).toBe(401);
  });

  it("is in the export, one row for each spell", async () => {
    const { slug, here, context } = await setUp();
    await here();
    t.wait(10 * SECOND);
    await here();
    const folder = mkdtempSync(path.join(tmpdir(), "truman-streams-export-"));
    dirs.push(folder);
    await exportStudy(t.db, slug, folder);
    const [header, row] = readFileSync(path.join(folder, "stream_spells.csv"), "utf8")
      .trim()
      .split("\n");
    expect(header).toBe(
      "participant_id,world_id,content_id,visit,joined_at,joined_seconds_in,left_at,left_seconds_in",
    );
    const cells = (row as string).split(",");
    expect(cells[0]).toBe(context.participantId);
    expect(cells.slice(3)).toEqual([
      "1",
      new Date(t.now().getTime() - 10000).toISOString(),
      "720",
      t.now().toISOString(),
      "730",
    ]);
    expect(readFileSync(path.join(folder, "codebook.md"), "utf8")).toContain("stream_spells.csv");
    t.wait(-10 * SECOND);
  });
});
