import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";
import { hasSimulatedWorlds, inTurn } from "./worlds.ts";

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
  studyVersion: string;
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

  it("doesn't count a grant's calls on a simulation copy, where a run makes far more", async () => {
    const { call } = await setUp();
    const statuses = new Set<number>();
    for (let n = 0; n < 700; n++) {
      statuses.add((await call("GET", "/about")).status);
    }
    expect([...statuses]).toEqual([200]);
  });

  it("can tell a database that holds simulated worlds, which only a copy may serve", async () => {
    expect(await hasSimulatedWorlds(plain.db)).toBe(false);
    const { lab, call } = await setUp();
    await body(await call("POST", "/worlds", simulatedWorld(lab.slug)));
    expect(await hasSimulatedWorlds(t.db)).toBe(true);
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
  it("lets a stand-in own a seat, named by its pseudonym", async () => {
    const { lab, call } = await setUp();
    const world = await body<World>(await call("POST", "/worlds", simulatedWorld(lab.slug)));
    const person = await body<{ pseudonym: string }>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "neighbour", kind: "stand-in" }),
    );
    const delegate = await body<{ owner?: string }>(
      await call("POST", `/worlds/${world.id}/seats`, {
        username: "delegate",
        kind: "resident",
        owner: person.pseudonym,
      }),
    );
    expect(delegate.owner).toBe(person.pseudonym);
  });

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

const BEATS = `
beats:
  - { id: two, when: { time: "2:00" }, do: { action: post, actor: ann, text: Two hours in } }
  - { id: six, when: { time: "6:00" }, do: { action: post, actor: ann, text: Six hours in } }
  - { id: after-six, when: { beat: six }, delay: "0:10", do: { action: comment, actor: ann, on: { beat: six }, text: And ten minutes on } }
  - { id: each, when: { time: "1:00" }, per: participant, do: { action: post, actor: ann, text: For each of you } }
`;

describe("moving a world's clock", () => {
  const after = (world: { opensAt: string }, hours: number) =>
    new Date(Date.parse(world.opensAt) + hours * HOUR).toISOString();
  const cast = async (call: Call, worldId: string) =>
    (await record(call, worldId)).filter(({ actor }) => actor.kind === "cast");
  const beatRuns = (worldId: string) =>
    t.db.select().from(schema.beatRuns).where(eq(schema.beatRuns.worldId, worldId));

  async function withBeats(beats = BEATS) {
    const { lab, call } = await setUp(t, { beats });
    await lab.launch();
    const make = async (opensIn?: number, more?: Record<string, unknown>) =>
      body<World & { closesAt: string; arrivalsCloseAt: string }>(
        await call("POST", "/worlds", simulatedWorld(lab.slug, opensIn, more)),
      );
    const move = (world: { id: string }, to: string) =>
      call("POST", `/worlds/${world.id}/clock`, { to });
    return { lab, call, make, move };
  }

  it("refuses a world that isn't simulated, and leaves its time alone", async () => {
    const { lab, call, move } = await withBeats();
    const real = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    await refused(await move(real, after(real, 1)), 409, "not-simulated");
    expect((await body<World>(await call("GET", `/worlds/${real.id}`))).now).toBe(
      t.now().toISOString(),
    );
  });

  it("makes what came due happen, oldest first, each at the time it was due", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const moved = await body<World>(await move(world, after(world, 7)));
    expect(moved.now).toBe(after(world, 7));
    expect(moved.state).toBe("open");
    const events = await cast(call, world.id);
    expect(events.map(({ at }) => at)).toEqual([
      after(world, 2),
      after(world, 6),
      after(world, 6 + 10 / 60),
    ]);
    expect(events.map(({ payload }) => payload.kind)).toEqual(["post", "post", "comment"]);
    // A beat for each participant is for nobody here, so it isn't written down at all.
    expect((await beatRuns(world.id)).map(({ beat }) => beat).sort()).toEqual([
      "after-six",
      "six",
      "two",
    ]);
    const rows = await t.db
      .select({ visibleAt: schema.content.visibleAt })
      .from(schema.content)
      .where(eq(schema.content.worldId, world.id));
    expect(rows.map(({ visibleAt }) => visibleAt?.toISOString()).sort()).toEqual([
      after(world, 2),
      after(world, 6),
      after(world, 6 + 10 / 60),
    ]);

    // The same move again changes nothing.
    const again = await body<World>(await move(world, after(world, 7)));
    expect(again.now).toBe(after(world, 7));
    expect(await cast(call, world.id)).toHaveLength(3);
  });

  it("only happens up to where the clock is", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    await body(await move(world, after(world, 3)));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([after(world, 2)]);
    await body(await move(world, after(world, 6.1)));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([
      after(world, 2),
      after(world, 6),
    ]);
  });

  it("can't go backwards", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    await body(await move(world, after(world, 5)));
    await refused(await move(world, after(world, 4)), 409, "clock-backwards");
    expect((await body<World>(await call("GET", `/worlds/${world.id}`))).now).toBe(after(world, 5));
  });

  it("refuses a time that isn't one", async () => {
    const { make, move } = await withBeats();
    const world = await make();
    await refused(await move(world, "tomorrow"), 422, "invalid");
    await refused(await move({ id: "nothing-here" }, after(world, 1)), 404, "not-found");
  });

  it("closes arrivals, and the world, by its own clock", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const seat = await seatIn(call, world.id);
    expect((await body<World>(await move(world, after(world, 13)))).state).toBe("running");
    expect((await seat.post("still here")).status).toBe(200);
    expect((await body<World>(await move(world, world.closesAt))).state).toBe("closed");
    await refused(await seat.post("too late"), 409, "world-closed");
  });

  it("stamps what a seat does after a move with where the clock is", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const seat = await seatIn(call, world.id);
    await body(await move(world, after(world, 3)));
    const done = await body<{ eventId: string; result: { id: string } }>(
      await seat.post("three hours in"),
    );
    const mine = (await record(call, world.id)).find(
      ({ actor }) => actor.pseudonym === seat.pseudonym,
    );
    expect(mine?.at).toBe(after(world, 3));
    const [row] = await t.db
      .select()
      .from(schema.content)
      .where(eq(schema.content.id, done.result.id));
    expect(row?.visibleAt?.toISOString()).toBe(after(world, 3));
  });

  it("has the cast act in a world with nobody in it, and in one with only a stand-in", async () => {
    const { call, make, move } = await withBeats();
    const empty = await make();
    await body(await move(empty, after(empty, 2.5)));
    expect(await cast(call, empty.id)).toHaveLength(1);

    const played = await make();
    const standIn = await seatIn(call, played.id, "stand-in", "played");
    expect((await standIn.post("hello")).status).toBe(200);
    await body(await move(played, after(played, 2.5)));
    expect(await cast(call, played.id)).toHaveLength(1);
    expect((await beatRuns(played.id)).map(({ beat }) => beat)).toEqual(["two"]);
  });

  it("gets through many beats in one move, in order", async () => {
    const quarters = Array.from({ length: 20 }, (_, index) => index + 1);
    const time = (quarter: number) =>
      `${Math.floor(quarter / 4)}:${String((quarter % 4) * 15).padStart(2, "0")}`;
    const { call, make, move } = await withBeats(
      `beats:\n${quarters
        .map(
          (quarter) =>
            `  - { id: q${quarter}, when: { time: "${time(quarter)}" }, do: { action: post, actor: ann, text: Quarter ${quarter} } }`,
        )
        .join("\n")}\n`,
    );
    const world = await make();
    await body(await move(world, after(world, 30)));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual(
      quarters.map((quarter) => after(world, quarter / 4)),
    );
  });

  it("does nothing twice when two moves of one world arrive together", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const both = await Promise.all([move(world, after(world, 6.5)), move(world, after(world, 7))]);
    // The later time always holds. The earlier one is refused if it arrived second.
    expect(both[1]?.status).toBe(200);
    expect([200, 409]).toContain(both[0]?.status);
    expect((await body<World>(await call("GET", `/worlds/${world.id}`))).now).toBe(after(world, 7));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([
      after(world, 2),
      after(world, 6),
      after(world, 6 + 10 / 60),
    ]);
  });

  it("takes a seat's actions and a move sent together one at a time", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const seat = await seatIn(call, world.id);
    const sent = await Promise.all([
      seat.post("first"),
      move(world, after(world, 7)),
      seat.post("second"),
      seat.post("third"),
    ]);
    expect(sent.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    const events = await record(call, world.id);
    // Whatever was sent before the move is at the opening time, and whatever came after is at the
    // moved time. Nothing is in between, and the record is in order of time.
    const mine = events.filter(({ actor }) => actor.pseudonym === seat.pseudonym);
    expect(mine).toHaveLength(3);
    for (const { at } of mine) {
      expect([world.opensAt, after(world, 7)]).toContain(at);
    }
    const times = events.map(({ at }) => Date.parse(at));
    expect(times).toEqual([...times].sort((x, y) => x - y));
    expect(events.filter(({ actor }) => actor.kind === "cast")).toHaveLength(3);
  });

  it("keeps a look sent with a move from deciding beats out of turn", async () => {
    // The second beat replies to what the first made, so it only happens if the first already has.
    const { call, make, move } = await withBeats(`
beats:
  - { id: first, when: { time: "2:00" }, do: { action: post, actor: ann, text: First } }
  - { id: reply, when: { time: "2:30" }, do: { action: comment, actor: ann, on: { beat: first }, text: A reply to it } }
  - { id: third, when: { time: "3:00" }, do: { action: post, actor: ann, text: Third } }
  - { id: fourth, when: { time: "3:30" }, do: { action: comment, actor: ann, on: { beat: third }, text: A reply to that } }
`);
    for (let attempt = 0; attempt < 6; attempt++) {
      const world = await make();
      const seat = await seatIn(call, world.id);
      const look = () => call("POST", `/seats/${seat.id}/look`, { action: "read_feed", input: {} });
      const sent = await Promise.all([
        move(world, after(world, 7)),
        look(),
        look(),
        look(),
        look(),
      ]);
      expect(sent.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
      expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([
        after(world, 2),
        after(world, 2.5),
        after(world, 3),
        after(world, 3.5),
      ]);
    }
  });

  it("has a beat that waits for a researcher happen as written, at the time it was due", async () => {
    const { call, make, move } = await withBeats(`
beats:
  - { id: asks, when: { time: "2:00" }, approve: true, do: { action: post, actor: ann, text: Approved by nobody } }
`);
    const world = await make();
    await body(await move(world, after(world, 7)));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([after(world, 2)]);
    expect((await beatRuns(world.id)).map(({ status }) => status)).toEqual(["fired"]);
  });

  it("gets through more due beats than one catch-up decides", async () => {
    const { call, make, move } = await withBeats(`
beats:
  - { id: answer, when: { participant: post }, per: world, max: 30, delay: "1:00", do: { action: post, actor: ann, text: Noted } }
`);
    const world = await make();
    const seat = await seatIn(call, world.id);
    for (let n = 0; n < 30; n++) {
      expect((await seat.post(`post ${n}`)).status).toBe(200);
    }
    await body(await move(world, after(world, 2)));
    const events = await cast(call, world.id);
    expect(events).toHaveLength(30);
    expect(new Set(events.map(({ at }) => at))).toEqual(new Set([after(world, 1)]));
  });

  it("leaves every other world where it was", async () => {
    const { call, make, move } = await withBeats();
    const [a, b] = [await make(), await make(24 * 400)];
    const real = await body<World>(
      await call("POST", "/worlds", t.newWorld(a.studyVersion.split("@")[0] as string)),
    );
    await body(await move(a, after(a, 30)));
    const other = await body<World>(await call("GET", `/worlds/${b.id}`));
    expect(other.now).toBe(b.opensAt);
    expect(await cast(call, b.id)).toHaveLength(0);
    expect((await body<World>(await call("GET", `/worlds/${real.id}`))).now).toBe(
      t.now().toISOString(),
    );
  });

  it("pauses and closes by the world's time", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    await body(await move(world, after(world, 4)));
    expect((await body<World>(await call("POST", `/worlds/${world.id}/pause`))).state).toBe(
      "paused",
    );
    expect((await body<World>(await call("POST", `/worlds/${world.id}/resume`))).state).toBe(
      "open",
    );
    expect((await body<World>(await call("POST", `/worlds/${world.id}/close`))).state).toBe(
      "closed",
    );
    const [row] = await t.db.select().from(schema.worlds).where(eq(schema.worlds.id, world.id));
    expect(row?.closedAt?.toISOString()).toBe(after(world, 4));
    // The cast does nothing in a world that has closed, however far its clock is moved.
    await body(await move(world, after(world, 8)));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([after(world, 2)]);
  });

  it("decides again a beat that a failed move left half decided, on the next move", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    await body(await move(world, after(world, 1)));
    // What a move that died while deciding leaves behind: the beat claimed, and never finished.
    await t.db.insert(schema.beatRuns).values({
      worldId: world.id,
      beat: "two",
      run: 0,
      trigger: { kind: "time" },
      triggeredAt: new Date(after(world, 2)),
      dueAt: new Date(after(world, 2)),
      status: "skipped",
      reason: "being decided",
      decidedAt: new Date(after(world, 2.5)),
    });
    await body(await move(world, after(world, 2.6)));
    expect((await cast(call, world.id)).map(({ at }) => at)).toEqual([after(world, 2)]);
  });

  /**
   * Sends requests to a simulated world while it's busy, each once the one before has had time to
   * join the queue, and then lets them go. Sent all at once, which joins first is down to chance.
   */
  async function oneAfterAnother(worldId: string, ...send: (() => Promise<Response> | Response)[]) {
    let free = () => {};
    const busy = inTurn(worldId, () => new Promise<void>((done) => (free = done)));
    const sent: Promise<Response>[] = [];
    for (const each of send) {
      sent.push(Promise.resolve(each()));
      await new Promise((later) => setTimeout(later, 250));
    }
    free();
    await busy;
    return Promise.all(sent);
  }

  it("takes a close sent with a move after the move, at the time it moved to", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const [moved, closed] = await oneAfterAnother(
      world.id,
      () => move(world, after(world, 7)),
      () => call("POST", `/worlds/${world.id}/close`),
    );
    expect(moved?.status).toBe(200);
    expect((await body<World>(closed as Response)).state).toBe("closed");
    const [row] = await t.db.select().from(schema.worlds).where(eq(schema.worlds.id, world.id));
    expect(row?.closedAt?.toISOString()).toBe(after(world, 7));
    expect(await cast(call, world.id)).toHaveLength(3);
  });

  it("pauses a seat asked to with a move after the move, at the time it moved to", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const seat = await body<{ id: string }>(
      await call("POST", `/worlds/${world.id}/seats`, { username: "late_seat", kind: "stand-in" }),
    );
    const [, paused] = await oneAfterAnother(
      world.id,
      () => move(world, after(world, 3)),
      () => call("POST", `/seats/${seat.id}/pause`),
    );
    expect(paused?.status).toBe(200);
    const [row] = await t.db.select().from(schema.seats).where(eq(schema.seats.id, seat.id));
    expect(row?.pausedAt?.toISOString()).toBe(after(world, 3));
  });

  it("refuses an action that waited behind the pause of its seat", async () => {
    const { call, make, move } = await withBeats();
    const world = await make();
    const seat = await seatIn(call, world.id);
    const [, paused, posted] = await oneAfterAnother(
      world.id,
      () => move(world, after(world, 7)),
      () => call("POST", `/seats/${seat.id}/pause`),
      () => seat.post("too late"),
    );
    expect(paused?.status).toBe(200);
    await refused(posted as Response, 409, "seat-paused");
  });
});

describe("a stand-in", () => {
  it("is a seat in a simulated world, marked as one in the record, and isn't a person", async () => {
    const { lab, call } = await setUp();
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", simulatedWorld(lab.slug)));
    const standIn = await seatIn(call, world.id, "stand-in", "played");
    expect((await standIn.post("hello, as a participant would")).status).toBe(200);
    const [event] = (await record(call, world.id)).filter(
      ({ actor }) => actor.pseudonym === standIn.pseudonym,
    );
    expect(event?.actor.kind).toBe("stand-in");
    expect(await body<World>(await call("GET", `/worlds/${world.id}`))).toMatchObject({
      people: 0,
      seats: 1,
      state: "open",
    });
  });

  it("is refused in a world that isn't simulated, in a copy too", async () => {
    const { lab, call } = await setUp();
    await lab.launch();
    const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
    const message = await refused(
      await call("POST", `/worlds/${world.id}/seats`, { username: "played", kind: "stand-in" }),
      422,
      "invalid",
    );
    expect(message).toMatch(/simulated/);
    expect((await body<World>(await call("GET", `/worlds/${world.id}`))).seats).toBe(0);
  });
});
