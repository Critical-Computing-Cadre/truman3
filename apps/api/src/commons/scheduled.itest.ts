import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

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
