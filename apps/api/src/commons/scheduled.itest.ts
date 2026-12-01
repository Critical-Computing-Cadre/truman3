import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { exportStudy } from "@truman3/study-export";
import { deleteParticipant } from "@truman3/study-import";
import { parse } from "csv-parse/sync";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";
import { writeDueItems } from "./watched.ts";

/**
 * The scheduled door (ADR 120): words placed under a seat's name at a set time, and the study's own
 * watched items run in a world, each marked `watched` in the record.
 */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest({ simulation: true });
});
afterAll(async () => {
  await t.destroy();
});

const HOUR = 3_600_000;
const SCHEDULED = "{ made: on-request, scheduled: true }";
const WATCHED = "id,actor,body,on\nv-post,ann,A rude post,\nv-comment,ann,A rude comment,p1\n";

type World = { id: string; opensAt: string; closesAt: string };
type Seat = { id: string; pseudonym: string };

const body = async <T>(response: Response) => {
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};
const refused = async (response: Response, status: number, error: string) => {
  expect(response.status).toBe(status);
  expect(((await response.json()) as { error: string }).error).toBe(error);
};
const hoursAfter = (time: string, hours: number) =>
  new Date(Date.parse(time) + hours * HOUR).toISOString();

/** A simulated world of a study with the door on, and a resident's seat in it. */
async function setUp(worlds = SCHEDULED) {
  const lab = await t.lab({ worlds, files: { "watched.csv": WATCHED } });
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const world = await body<World>(
    await call("POST", "/worlds", t.newWorld(lab.slug, { simulated: true }, 24 * 365)),
  );
  const seat = await body<Seat>(
    await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
  );
  const items = () =>
    t.db.select().from(schema.watchedItems).where(eq(schema.watchedItems.worldId, world.id));
  return { lab, call, world, seat, items };
}

describe("placing and scheduling", () => {
  it("says the door is there when the study turns it on", async () => {
    const on = await setUp();
    expect(
      (await body<{ doors: { scheduled: boolean } }>(await on.call("GET", "/about"))).doors,
    ).toMatchObject({ scheduled: true });
    const off = await setUp("{ made: on-request }");
    expect(
      (await body<{ doors: { scheduled: boolean } }>(await off.call("GET", "/about"))).doors,
    ).toMatchObject({ scheduled: false });
  });

  it("places an item once, however often it's sent, and answers it as given", async () => {
    const { call, world, seat, items } = await setUp();
    const item = { id: "v01", at: hoursAfter(world.opensAt, 5), text: "hello, placed" };
    expect(await body(await call("POST", `/seats/${seat.id}/placed`, item))).toEqual(item);
    expect(await body(await call("POST", `/seats/${seat.id}/placed`, item))).toEqual(item);
    const rows = await items();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ref: "v01", source: "placed", body: "hello, placed" });
    expect(rows[0]?.contentId).toBeNull();
  });

  it("refuses an item after the world closes, and a study without the door", async () => {
    const { call, world, seat } = await setUp();
    await refused(
      await call("POST", `/seats/${seat.id}/placed`, {
        id: "v01",
        at: hoursAfter(world.closesAt, 1),
        text: "too late",
      }),
      422,
      "invalid",
    );
    const off = await setUp("{ made: on-request }");
    await refused(
      await off.call("POST", `/seats/${off.seat.id}/placed`, {
        id: "v01",
        at: hoursAfter(off.world.opensAt, 1),
        text: "hello",
      }),
      422,
      "invalid",
    );
    await refused(
      await off.call("POST", `/worlds/${off.world.id}/scheduled`, {
        items: [{ id: "v-post", at: hoursAfter(off.world.opensAt, 1) }],
      }),
      422,
      "invalid",
    );
  });

  it("schedules the study's own items, and refuses one it doesn't have, scheduling nothing", async () => {
    const { call, world, items } = await setUp();
    const asked = { items: [{ id: "v-comment", at: hoursAfter(world.opensAt, 3) }] };
    expect(await body(await call("POST", `/worlds/${world.id}/scheduled`, asked))).toEqual(asked);
    const [row] = await items();
    expect(row).toMatchObject({ ref: "v-comment", source: "script", body: "A rude comment" });
    expect(row?.parentContentId).not.toBeNull();

    await refused(
      await call("POST", `/worlds/${world.id}/scheduled`, {
        items: [
          { id: "v-post", at: hoursAfter(world.opensAt, 4) },
          { id: "no-such-item", at: hoursAfter(world.opensAt, 4) },
        ],
      }),
      422,
      "invalid",
    );
    expect(await items()).toHaveLength(1);
  });

  it("refuses a batch too big to be a study's schedule, and an id too long", async () => {
    const { call, world } = await setUp();
    const at = hoursAfter(world.opensAt, 1);
    const many = Array.from({ length: 1001 }, () => ({ id: "v-post", at }));
    await refused(
      await call("POST", `/worlds/${world.id}/scheduled`, { items: many }),
      422,
      "invalid",
    );
    await refused(
      await call("POST", `/worlds/${world.id}/scheduled`, { items: [{ id: "x".repeat(101), at }] }),
      422,
      "invalid",
    );
  });

  it("is 404 to another study's grant, and for a removed seat", async () => {
    const { call, world, seat } = await setUp();
    const other = await setUp();
    const at = hoursAfter(world.opensAt, 3);
    await refused(
      await other.call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "x" }),
      404,
      "not-found",
    );
    await refused(
      await other.call("POST", `/worlds/${world.id}/scheduled`, {
        items: [{ id: "v-post", at }],
      }),
      404,
      "not-found",
    );
    await body(await call("DELETE", `/seats/${seat.id}`));
    await refused(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "x" }),
      404,
      "not-found",
    );
  });
});

describe("writing them when they come due", () => {
  const move = (call: Awaited<ReturnType<typeof setUp>>["call"], world: World, hours: number) =>
    call("POST", `/worlds/${world.id}/clock`, { to: hoursAfter(world.opensAt, hours) });
  const written = (worldId: string) =>
    t.db
      .select()
      .from(schema.content)
      .where(eq(schema.content.worldId, worldId))
      .then((rows) => rows.filter(({ watched }) => watched !== null));
  const eventsFor = (contentId: string) =>
    t.db.select().from(schema.events).where(eq(schema.events.targetContentId, contentId));

  it("writes a placed item under the seat's name at its time, marked as watched", async () => {
    const { call, world, seat } = await setUp();
    const at = hoursAfter(world.opensAt, 5);
    await body(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "hello, placed" }),
    );
    await body(await move(call, world, 4));
    expect(await written(world.id)).toEqual([]);
    await body(await move(call, world, 6));
    const [item, ...more] = await written(world.id);
    expect(more).toEqual([]);
    expect(item).toMatchObject({
      kind: "post",
      body: "hello, placed",
      watched: "v01",
      authorActorId: seat.pseudonym,
    });
    const [event] = await eventsFor(item?.id as string);
    expect(event).toMatchObject({
      type: "content.created",
      source: "researcher",
      actorId: seat.pseudonym,
    });
    expect(event?.occurredAt.toISOString()).toBe(at);

    const reader = await body<Seat>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "neighbour", kind: "stand-in" }),
    );
    const feed = await call("POST", `/seats/${reader.id}/look`, { action: "read_feed", input: {} });
    expect(JSON.stringify(await body(feed))).toContain("hello, placed");
  });

  it("never writes an item due while its seat is paused, or after it's removed", async () => {
    const { call, world, seat, items } = await setUp();
    const other = await body<Seat>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "helper-2", kind: "resident" }),
    );
    const at = hoursAfter(world.opensAt, 2);
    await body(await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "hello" }));
    await body(await call("POST", `/seats/${other.id}/placed`, { id: "v02", at, text: "hello" }));
    await body(await call("POST", `/seats/${seat.id}/pause`));
    await body(await call("DELETE", `/seats/${other.id}`));
    await body(await move(call, world, 3));
    await body(await call("POST", `/seats/${seat.id}/resume`));
    await body(await move(call, world, 5));
    expect(await written(world.id)).toEqual([]);
    expect((await items()).map(({ ref, skipped }) => [ref, skipped]).sort()).toEqual([
      ["v01", "its seat was paused"],
      ["v02", "its seat was removed"],
    ]);
  });

  it("writes nothing placed or scheduled while its world is paused, or after it's closed early", async () => {
    for (const stop of ["pause", "close"] as const) {
      const { call, world, seat } = await setUp();
      const at = hoursAfter(world.opensAt, 5);
      await body(
        await call("POST", `/seats/${seat.id}/placed`, { id: "v-placed", at, text: "hello" }),
      );
      await body(
        await call("POST", `/worlds/${world.id}/scheduled`, { items: [{ id: "v-post", at }] }),
      );
      await body(await move(call, world, 4));
      await body(await call("POST", `/worlds/${world.id}/${stop}`));
      await move(call, world, 6);
      if (stop === "pause") {
        await body(await call("POST", `/worlds/${world.id}/resume`));
      }
      await move(call, world, 8);
      expect([stop, await written(world.id)]).toEqual([stop, []]);
    }
  });

  it("runs the study's own items when scheduled, as the cast member, as a post or a comment", async () => {
    const { call, world } = await setUp();
    const at = hoursAfter(world.opensAt, 3);
    await body(
      await call("POST", `/worlds/${world.id}/scheduled`, {
        items: [
          { id: "v-post", at },
          { id: "v-comment", at },
        ],
      }),
    );
    await body(await move(call, world, 10));
    const rows = await written(world.id);
    const post = rows.find(({ watched }) => watched === "v-post");
    const comment = rows.find(({ watched }) => watched === "v-comment");
    expect(post).toMatchObject({ kind: "post", body: "A rude post", parentId: null });
    expect(comment).toMatchObject({ kind: "comment", body: "A rude comment" });
    expect(comment?.parentId).not.toBeNull();
    const [event] = await eventsFor(post?.id as string);
    expect(event).toMatchObject({ source: "script" });
    expect(event?.occurredAt.toISOString()).toBe(at);
    const [ann] = await t.db
      .select({ id: schema.actors.id })
      .from(schema.actors)
      .where(eq(schema.actors.id, post?.authorActorId as string));
    expect(ann).toBeDefined();
  });

  it("writes an item placed for before its world opens at the first catch-up after, at its own time", async () => {
    const { call, world, seat } = await setUp();
    const at = hoursAfter(world.opensAt, -1);
    await body(await call("POST", `/seats/${seat.id}/placed`, { id: "early", at, text: "early" }));
    await body(await move(call, world, 1));
    const [item] = await written(world.id);
    expect(item?.watched).toBe("early");
    const [event] = await eventsFor(item?.id as string);
    expect(event?.occurredAt.toISOString()).toBe(at);
  });

  it("writes an item once when two catch-ups run at once", async () => {
    const { call, world, seat } = await setUp();
    await body(
      await call("POST", `/seats/${seat.id}/placed`, {
        id: "v01",
        at: hoursAfter(world.opensAt, -1),
        text: "once",
      }),
    );
    const now = new Date(hoursAfter(world.opensAt, 1));
    const counts = await Promise.all([
      writeDueItems(t.db, world.id, now),
      writeDueItems(t.db, world.id, now),
    ]);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
    expect(await written(world.id)).toHaveLength(1);
  });
});

describe("in a world on the real time", () => {
  it("never writes an item that came due while its seat was paused, though nobody looked then", async () => {
    const lab = await t.lab({ worlds: SCHEDULED, files: { "watched.csv": WATCHED } });
    const call = t.commons((await lab.grant()).token);
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    const seat = await body<Seat>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
    );
    const at = new Date(t.now().getTime() + HOUR).toISOString();
    await body(await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "hello" }));
    await body(await call("POST", `/seats/${seat.id}/pause`));
    t.setNow(new Date(t.now().getTime() + 2 * HOUR));
    await body(await call("POST", `/seats/${seat.id}/resume`));
    expect(await writeDueItems(t.db, world.id, t.now())).toBe(0);
    const [row] = await t.db
      .select()
      .from(schema.watchedItems)
      .where(eq(schema.watchedItems.worldId, world.id));
    expect(row).toMatchObject({ contentId: null, skipped: "its seat was paused" });
  });
});

describe("in the record", () => {
  type RecordEvent = {
    action: string;
    class: string;
    actor: { pseudonym: string; kind: string };
    target?: { type: string; id: string };
    inReplyTo?: { type: string; id: string };
    watched?: string;
    at: string;
  };
  const recordOf = async (call: Awaited<ReturnType<typeof setUp>>["call"], worldId: string) =>
    (
      await body<{ events: RecordEvent[] }>(
        await call("GET", `/worlds/${worldId}/record?limit=500`),
      )
    ).events;

  it("marks placed and scheduled items as watched, by whose name they're under", async () => {
    const { call, world, seat } = await setUp();
    const at = hoursAfter(world.opensAt, 2);
    await body(await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "placed" }));
    await body(
      await call("POST", `/worlds/${world.id}/scheduled`, {
        items: [
          { id: "v-post", at },
          { id: "v-comment", at },
        ],
      }),
    );
    await body(
      await call("POST", `/worlds/${world.id}/clock`, { to: hoursAfter(world.opensAt, 3) }),
    );
    const watched = (await recordOf(call, world.id)).filter((event) => event.watched);
    const byId = new Map(watched.map((event) => [event.watched, event]));
    expect(byId.get("v01")).toMatchObject({
      class: "write",
      actor: { pseudonym: seat.pseudonym, kind: "resident" },
    });
    expect(byId.get("v01")?.at).toBe(at);
    expect(byId.get("v-post")).toMatchObject({ class: "write", actor: { kind: "cast" } });
    expect(byId.get("v-comment")).toMatchObject({ class: "reply", actor: { kind: "cast" } });
    expect(byId.get("v-comment")?.inReplyTo?.type).toBe("content");
  });

  it("says a reply to a watched item replies to it", async () => {
    const { call, world, seat } = await setUp();
    await body(
      await call("POST", `/worlds/${world.id}/scheduled`, {
        items: [{ id: "v-post", at: hoursAfter(world.opensAt, 1) }],
      }),
    );
    await body(
      await call("POST", `/worlds/${world.id}/clock`, { to: hoursAfter(world.opensAt, 2) }),
    );
    const offense = (await recordOf(call, world.id)).find((event) => event.watched === "v-post");
    const replied = await body<{ eventId: string }>(
      await call("POST", `/seats/${seat.id}/act`, {
        action: "comment",
        input: { on: offense?.target?.id, text: "That's not okay." },
        clientId: "client-objection-1",
      }),
    );
    const reply = (await recordOf(call, world.id)).find(
      (event) => event.target && event.action === "content.created" && event.inReplyTo,
    );
    expect(reply?.inReplyTo).toEqual(offense?.target);
    expect(replied.eventId).toBeTruthy();
  });

  it("speaks contract 0.4", async () => {
    const { call } = await setUp();
    expect(await body(await call("GET", "/about"))).toMatchObject({ contract: "0.4" });
  });
});

describe("in the export", () => {
  const storage = createStorage(storageConfigFromEnv());
  afterAll(() => storage.close());

  const exported = async (slug: string, file: string) => {
    const folder = mkdtempSync(path.join(tmpdir(), "truman-scheduled-export-"));
    try {
      await exportStudy(t.db, slug, folder);
      return parse(readFileSync(path.join(folder, file), "utf8"), {
        columns: true,
      }) as Record<string, string>[];
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };

  it("lists every item placed or scheduled, and whether it was written, and keeps it through a withdrawal", async () => {
    const lab = await t.lab({ worlds: SCHEDULED, files: { "watched.csv": WATCHED } });
    const call = t.commons((await lab.grant()).token);
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    const seat = await body<Seat>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
    );
    const soon = new Date(t.now().getTime() + HOUR).toISOString();
    await body(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at: soon, text: "placed" }),
    );
    await body(
      await call("POST", `/worlds/${world.id}/scheduled`, { items: [{ id: "v-post", at: soon }] }),
    );
    const later = new Date(t.now().getTime() + 3 * HOUR).toISOString();
    await body(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v02", at: later, text: "never" }),
    );
    t.setNow(new Date(t.now().getTime() + 2 * HOUR));
    expect(await writeDueItems(t.db, world.id, t.now())).toBe(2);
    await body(await call("POST", `/seats/${seat.id}/pause`));
    t.setNow(new Date(t.now().getTime() + 2 * HOUR));
    await body(await call("POST", `/seats/${seat.id}/resume`));

    // Someone answers the scheduled item, then leaves the study.
    const link = await body<{ url: string }>(
      await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" }),
    );
    const someone = await t.person(lab.slug, new URL(link.url).searchParams.get("w") as string);
    const [offense] = await t.db
      .select({ id: schema.content.id })
      .from(schema.content)
      .where(and(eq(schema.content.watched, "v-post"), eq(schema.content.worldId, world.id)));
    const replied = await t.app.request(`/content/${offense?.id}/comments`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: someone.cookie },
      body: JSON.stringify({
        clientEventId: crypto.randomUUID(),
        occurredAt: t.now().toISOString(),
        body: "That's not okay.",
      }),
    });
    expect(replied.status).toBe(200);

    const placed = await exported(lab.slug, "placed.csv");
    const rows = placed.map(({ item, source, under, written, skipped }) => ({
      item,
      source,
      under,
      written,
      skipped,
    }));
    expect(rows.sort((a, b) => String(a.item).localeCompare(String(b.item)))).toEqual([
      { item: "v-post", source: "script", under: "ann", written: "true", skipped: "" },
      { item: "v01", source: "placed", under: "helper", written: "true", skipped: "" },
      {
        item: "v02",
        source: "placed",
        under: "helper",
        written: "false",
        skipped: "its seat was paused",
      },
    ]);
    // The codebook doesn't claim an unwritten item never will be: one may only be waiting.
    const folder = mkdtempSync(path.join(tmpdir(), "truman-scheduled-codebook-"));
    await exportStudy(t.db, lab.slug, folder);
    const codebook = readFileSync(path.join(folder, "codebook.md"), "utf8");
    rmSync(folder, { recursive: true, force: true });
    expect(codebook).toContain("hadn't been written yet");
    const content = await exported(lab.slug, "content.csv");
    expect(content.find(({ watched }) => watched === "v-post")?.body).toBe("A rude post");
    expect(content.some(({ body: text }) => text === "That's not okay.")).toBe(true);

    const [member] = await t.db
      .select({ id: schema.worldMemberships.participantId })
      .from(schema.worldMemberships)
      .where(eq(schema.worldMemberships.worldId, world.id));
    await deleteParticipant(t.db, storage, member?.id as string, "asked to leave", "test");
    expect(await exported(lab.slug, "placed.csv")).toEqual(placed);
    expect(
      (await exported(lab.slug, "content.csv")).some(
        ({ body: text }) => text === "That's not okay.",
      ),
    ).toBe(false);
  });
});

describe("resuming, on the real time", () => {
  /** A world on the real time, with a seat, whose items come due an hour from now. */
  async function realTime() {
    const lab = await t.lab({ worlds: SCHEDULED, files: { "watched.csv": WATCHED } });
    const call = t.commons((await lab.grant()).token);
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    const seat = await body<Seat>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
    );
    const inAnHour = new Date(t.now().getTime() + HOUR).toISOString();
    const rows = () =>
      t.db.select().from(schema.watchedItems).where(eq(schema.watchedItems.worldId, world.id));
    return { lab, call, world, seat, inAnHour, rows };
  }

  it("never writes what came due while its world was paused, though nobody looked then", async () => {
    const { call, world, seat, inAnHour, rows } = await realTime();
    await body(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at: inAnHour, text: "hi" }),
    );
    await body(await call("POST", `/worlds/${world.id}/pause`));
    t.setNow(new Date(t.now().getTime() + 2 * HOUR));
    await body(await call("POST", `/worlds/${world.id}/resume`));
    expect(await writeDueItems(t.db, world.id, t.now())).toBe(0);
    expect(await rows()).toMatchObject([{ contentId: null, skipped: "its world was paused" }]);
  });

  it("writes what came due when resuming a world or seat that wasn't paused", async () => {
    const { call, world, seat, inAnHour, rows } = await realTime();
    await body(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at: inAnHour, text: "hi" }),
    );
    await body(
      await call("POST", `/worlds/${world.id}/scheduled`, {
        items: [{ id: "v-post", at: inAnHour }],
      }),
    );
    t.setNow(new Date(t.now().getTime() + 2 * HOUR));
    await body(await call("POST", `/seats/${seat.id}/resume`));
    await body(await call("POST", `/worlds/${world.id}/resume`));
    const settled = await rows();
    expect(settled.map(({ skipped }) => skipped)).toEqual([null, null]);
    expect(settled.every(({ contentId }) => contentId !== null)).toBe(true);
  });

  it("writes an item placed during a pause for a time before it", async () => {
    const { call, world, seat, rows } = await realTime();
    await body(await call("POST", `/worlds/${world.id}/pause`));
    const before = new Date(t.now().getTime() - HOUR).toISOString();
    await body(
      await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at: before, text: "hi" }),
    );
    await body(await call("POST", `/worlds/${world.id}/resume`));
    expect(await rows()).toMatchObject([{ skipped: null }]);
    expect((await rows())[0]?.contentId).not.toBeNull();
  });
});

describe("deleting a study", () => {
  it("takes its watched items with it", async () => {
    const lab = await t.lab({ worlds: SCHEDULED, files: { "watched.csv": WATCHED } });
    const call = t.commons((await lab.grant()).token);
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    const seat = await body<Seat>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
    );
    const at = new Date(t.now().getTime() - 1000).toISOString();
    await body(await call("POST", `/seats/${seat.id}/placed`, { id: "v01", at, text: "hi" }));
    await body(
      await call("POST", `/worlds/${world.id}/scheduled`, { items: [{ id: "v-post", at }] }),
    );
    expect(await writeDueItems(t.db, world.id, t.now())).toBe(2);
    await lab.stop();
    expect(
      (await lab.admin("PUT", `/admin/studies/${lab.studyId}/archived`, { archived: true })).status,
    ).toBe(200);

    await t.db.execute(sql`select delete_study(${lab.studyId}, 'test')`);

    expect(
      await t.db
        .select()
        .from(schema.watchedItems)
        .where(eq(schema.watchedItems.worldId, world.id)),
    ).toEqual([]);
    expect(
      await t.db
        .select()
        .from(schema.watchedScripts)
        .where(eq(schema.watchedScripts.studyVersionId, lab.versionId)),
    ).toEqual([]);
  });
});
