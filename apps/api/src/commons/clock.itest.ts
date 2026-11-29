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

describe("real people and simulated worlds", () => {
  const peopleIn = async (worldId: string) => {
    const rows = await t.db
      .select()
      .from(schema.worldMemberships)
      .where(eq(schema.worldMemberships.worldId, worldId));
    return rows.length;
  };

  async function withBoth() {
    const { lab, call } = await setUp();
    await lab.launch();
    // Open by the real time as well as by its own, so only being simulated keeps people out.
    const simulated = await body<World>(
      await call("POST", "/worlds", simulatedWorld(lab.slug, -1)),
    );
    const real = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    return { lab, call, simulated, real };
  }

  it("refuses a join link that names a simulated world, and says which", async () => {
    const { call, simulated, real } = await withBoth();
    const message = await refused(
      await call("POST", "/join-links", { worldIds: [real.id, simulated.id], fill: "in-order" }),
      422,
      "invalid",
    );
    expect(message).toContain(simulated.id);
    expect(message).not.toContain(real.id);
  });

  it("sends an arrival through a link to its real worlds only", async () => {
    const { lab, call, simulated, real } = await withBoth();
    const link = await body<{ url: string }>(
      await call("POST", "/join-links", { worldIds: [real.id], fill: "in-order" }),
    );
    const code = new URL(link.url).searchParams.get("w") as string;
    expect((await t.enter(lab.slug, code)).status).toBe(200);
    expect(await peopleIn(real.id)).toBe(1);
    expect(await peopleIn(simulated.id)).toBe(0);
  });

  it("takes nobody through a link that came to name a simulated world some other way", async () => {
    const { lab, simulated } = await withBoth();
    // Nothing in the API makes a link like this. It's here for the day something does.
    await t.db.insert(schema.joinLinks).values({
      code: `slipped-${lab.id}`,
      studyId: lab.studyId,
      fill: "in-order",
      worldIds: [simulated.id],
    });
    expect((await t.enter(lab.slug, `slipped-${lab.id}`)).status).toBe(403);
    expect(await peopleIn(simulated.id)).toBe(0);
  });

  it("puts a researcher's test participant in a world of their own, not a simulated one", async () => {
    const { lab, simulated } = await withBoth();
    const pilot = await lab.admin("POST", `/admin/versions/${lab.versionId}/pilot`, {
      condition: "none",
    });
    expect(pilot.status).toBeLessThan(300);
    expect(await peopleIn(simulated.id)).toBe(0);
    const { people } = await body<World>(
      await t.commons((await lab.grant()).token)("GET", `/worlds/${simulated.id}`),
    );
    expect(people).toBe(0);
  });

  it("is kept by the database too: nobody can be written into a simulated world", async () => {
    const { lab, simulated, real } = await withBoth();
    const [participant] = await t.db
      .insert(schema.participants)
      .values({ studyId: lab.studyId, externalId: `direct-${lab.id}`, source: "test" })
      .returning();
    const member = async (worldId: string) => {
      const [actor] = await t.db
        .insert(schema.actors)
        .values({
          studyVersionId: lab.versionId,
          worldId,
          participantId: participant?.id as string,
          username: `direct-${worldId.slice(0, 8)}`,
          driver: "human",
        })
        .returning();
      return t.db.insert(schema.worldMemberships).values({
        worldId,
        participantId: participant?.id as string,
        actorId: actor?.id as string,
      });
    };
    await expect(member(simulated.id)).rejects.toThrow();
    expect(await peopleIn(simulated.id)).toBe(0);
    await member(real.id);
    expect(await peopleIn(real.id)).toBe(1);
  });
});
