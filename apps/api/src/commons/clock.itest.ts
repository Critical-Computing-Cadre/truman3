import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** Simulated worlds, each on a clock its caller moves, in a simulation copy of Truman. ADR 116. */

const HOUR = 60 * 60 * 1000;

let t: CommonsTest;
/** A Truman that isn't a simulation copy. */
let plain: CommonsTest;
beforeAll(async () => {
  [t, plain] = await Promise.all([createCommonsTest({ simulation: true }), createCommonsTest()]);
});
afterAll(async () => {
  await Promise.all([t.destroy(), plain.destroy()]);
});

async function setUp(on: CommonsTest = t, study?: Parameters<CommonsTest["lab"]>[0]) {
  const lab = await on.lab(study);
  const grant = await lab.grant();
  return { lab, call: on.commons(grant.token) };
}

const refused = async (response: Response, status: number, error: string) => {
  expect(response.status).toBe(status);
  const body = (await response.json()) as { error: string; message: string };
  expect(body.error).toBe(error);
  expect(body.message.length).toBeGreaterThan(0);
  return body.message;
};

type World = {
  id: string;
  simulated: boolean;
  state: string;
  now: string;
  opensAt: string;
  people: number;
  seats: number;
};
const body = async <T>(response: Response) => {
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

describe("the setting", () => {
  it("leaves the clock's door closed on a Truman that isn't a simulation copy", async () => {
    const { lab, call } = await setUp(plain);
    const about = await body<{ doors: { clock: boolean } }>(await call("GET", "/about"));
    expect(about.doors.clock).toBe(false);
    const world = await body<World>(await call("POST", "/worlds", plain.newWorld(lab.slug)));
    const moved = await call("POST", `/worlds/${world.id}/clock`, {
      to: new Date(plain.now().getTime() + HOUR).toISOString(),
    });
    expect(moved.status).toBe(404);
  });

  it("opens it on a simulation copy", async () => {
    const { call } = await setUp();
    const about = await body<{ doors: { clock: boolean } }>(await call("GET", "/about"));
    expect(about.doors.clock).toBe(true);
  });
});

/** What a simulated world is asked for with, opening `opensIn` hours from the test's present. */
const simulatedWorld = (slug: string, opensIn = 24 * 365, more: Record<string, unknown> = {}) =>
  t.newWorld(slug, { simulated: true, ...more }, opensIn);

describe("a simulated world", () => {
  it("starts at its opening time, open, and stays there whatever the real time does", async () => {
    const { lab, call } = await setUp();
    const asked = simulatedWorld(lab.slug);
    const world = await body<World>(await call("POST", "/worlds", asked));
    expect(world).toMatchObject({
      simulated: true,
      state: "open",
      now: asked.opensAt,
      opensAt: asked.opensAt,
    });
    t.wait(1);
    const again = await body<World>(await call("GET", `/worlds/${world.id}`));
    expect(again.now).toBe(asked.opensAt);
    expect(again.state).toBe("open");
  });

  it("is refused on a Truman that isn't a simulation copy", async () => {
    const { lab, call } = await setUp(plain);
    const message = await refused(
      await call("POST", "/worlds", plain.newWorld(lab.slug, { simulated: true })),
      422,
      "invalid",
    );
    expect(message).toMatch(/simulat/i);
  });

  it("isn't what a world is unless asked: a copy still makes real worlds, on the real time", async () => {
    const { lab, call } = await setUp();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    expect(world.simulated).toBe(false);
    expect(world.now).toBe(t.now().toISOString());
    t.wait(1);
    const again = await body<World>(await call("GET", `/worlds/${world.id}`));
    expect(again.now).toBe(t.now().toISOString());
  });
});

type RecordEvent = {
  at: string;
  action: string;
  actor: { pseudonym: string; kind: string };
  target?: { type: string; id: string };
  payload: Record<string, unknown>;
};
type Call = ReturnType<CommonsTest["commons"]>;
const record = async (call: Call, worldId: string) =>
  (await body<{ events: RecordEvent[] }>(await call("GET", `/worlds/${worldId}/record?limit=500`)))
    .events;

let acts = 0;
/** A seat in a world, and what it can be asked to do. */
async function seatIn(call: Call, worldId: string, kind = "resident", username = "helper") {
  const seat = await body<{ id: string; pseudonym: string }>(
    await call("POST", `/worlds/${worldId}/seats`, { username, kind }),
  );
  const act = (action: string, input: object, clientId = `clock-test-${acts++}`) =>
    call("POST", `/seats/${seat.id}/act`, { action, input, clientId });
  return { ...seat, act, post: (text: string) => act("post", { text }) };
}

describe("what a seat does in a simulated world", () => {
  it("is stamped with the world's time, in the record and on what it made", async () => {
    const { lab, call } = await setUp();
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", simulatedWorld(lab.slug)));
    const seat = await seatIn(call, world.id);
    const done = await body<{ result: { id: string } }>(await seat.post("hello from next year"));
    const [event] = (await record(call, world.id)).filter(
      ({ action }) => action === "content.created",
    );
    expect(event?.at).toBe(world.opensAt);
    const [row] = await t.db
      .select()
      .from(schema.content)
      .where(eq(schema.content.id, done.result.id));
    expect(row?.visibleAt?.toISOString()).toBe(world.opensAt);
    const [stored] = await t.db
      .select({ occurredAt: schema.events.occurredAt })
      .from(schema.events)
      .where(eq(schema.events.targetContentId, done.result.id));
    expect(stored?.occurredAt.toISOString()).toBe(world.opensAt);
  });

  it("is on its own world's time when two worlds act in the same moment", async () => {
    const { lab, call } = await setUp();
    await lab.launch();
    const [near, far] = await Promise.all(
      [24 * 30, 24 * 300].map(async (opensIn) => {
        const world = await body<World>(
          await call("POST", "/worlds", simulatedWorld(lab.slug, opensIn)),
        );
        return { world, seat: await seatIn(call, world.id) };
      }),
    );
    if (!near || !far) {
      throw new Error("Two worlds weren't made.");
    }
    const made = await Promise.all(
      [near, far, near, far].map(({ seat }, index) => seat.post(`at once ${index}`)),
    );
    for (const { world } of [near, far]) {
      const posts = (await record(call, world.id)).filter(
        ({ action }) => action === "content.created",
      );
      expect(posts.map(({ at }) => at)).toEqual([world.opensAt, world.opensAt]);
      const rows = await t.db
        .select({ visibleAt: schema.content.visibleAt })
        .from(schema.content)
        .where(eq(schema.content.worldId, world.id));
      expect(rows.map(({ visibleAt }) => visibleAt?.toISOString())).toEqual([
        world.opensAt,
        world.opensAt,
      ]);
    }
    expect(made.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
  });

  it("is on the real time in a world that isn't simulated", async () => {
    const { lab, call } = await setUp();
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    const seat = await seatIn(call, world.id);
    const done = await body<{ result: { id: string } }>(await seat.post("hello, today"));
    const [row] = await t.db
      .select()
      .from(schema.content)
      .where(eq(schema.content.id, done.result.id));
    expect(row?.visibleAt?.toISOString()).toBe(t.now().toISOString());
  });
});
