import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/**
 * The civic door (ADR 122): documents on seats, votes, and motions, which people in a made world
 * read, vote in, and raise. The tests follow the Long Commons contract's civic section.
 */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

const CIVIC = "{ made: on-request, civic: true }";

const HOUR = 3_600_000;
const hoursAfter = (time: string, hours: number) =>
  new Date(Date.parse(time) + hours * HOUR).toISOString();

type World = { id: string; opensAt: string; closesAt: string };
type Seat = { id: string; pseudonym: string; document?: object };
type Vote = {
  id: string;
  state: string;
  voters: number;
  counts: Record<string, Record<string, number>>;
  only?: string[];
};

const refused = async (response: Response, status: number, error: string) => {
  expect(response.status).toBe(status);
  expect(((await response.json()) as { error: string }).error).toBe(error);
};

/** The contract's own vote: limits for a helper, two items of two choices each. */
const limits = (closesAt: string, extra: Record<string, unknown> = {}) => ({
  title: "Limits for helper",
  items: [
    {
      id: "rate",
      text: "How often may it post?",
      choices: [
        { id: "two", text: "Twice a day" },
        { id: "one", text: "Once a day" },
      ],
    },
    {
      id: "tag",
      text: "Must it say it's an agent?",
      choices: [
        { id: "no", text: "No" },
        { id: "yes", text: "Yes" },
      ],
    },
  ],
  closesAt,
  ...extra,
});

/** A made world of a study with the civic door, a resident's seat, and a way to add people. */
async function setUp(worlds = CIVIC) {
  const lab = await t.lab({ worlds });
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const world = await body<World>(await call("POST", "/worlds", t.newWorld(lab.slug)));
  const seat = await body<Seat>(
    await call("POST", `/worlds/${world.id}/seats`, { username: "helper", kind: "resident" }),
  );
  const link = await body<{ url: string }>(
    await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" }),
  );
  const code = new URL(link.url).searchParams.get("w") as string;
  /** Someone who joins the world, with their pseudonym. */
  const person = async () => {
    const someone = await t.person(lab.slug, code);
    const [membership] = await t.db
      .select({ participantId: schema.worldMemberships.participantId })
      .from(schema.worldMemberships)
      .where(eq(schema.worldMemberships.worldId, world.id))
      .orderBy(schema.worldMemberships.joinedAt);
    const all = await t.db
      .select({ participantId: schema.worldMemberships.participantId })
      .from(schema.worldMemberships)
      .where(eq(schema.worldMemberships.worldId, world.id));
    return { ...someone, pseudonym: (all.at(-1) ?? membership)?.participantId as string };
  };
  return { lab, call, world, seat, person };
}

const body = async <T>(response: Response) => {
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

describe("the civic door", () => {
  it("says it's there when the study turns it on", async () => {
    const on = await t.lab({ worlds: CIVIC });
    const onCall = t.commons((await on.grant()).token);
    expect(
      (await body<{ doors: { civic: boolean } }>(await onCall("GET", "/about"))).doors,
    ).toMatchObject({
      civic: true,
    });
    const off = await t.lab();
    const offCall = t.commons((await off.grant()).token);
    expect(
      (await body<{ doors: { civic: boolean } }>(await offCall("GET", "/about"))).doors,
    ).toMatchObject({
      civic: false,
    });
  });
});

describe("documents, votes and motions, for the Long Commons", () => {
  it("puts a document on a seat, and replaces it", async () => {
    const { call, seat } = await setUp();
    expect(seat.document).toBeUndefined();
    const first = await body<Seat>(
      await call("POST", `/seats/${seat.id}/document`, { title: "Mandate, version 1", text: "a" }),
    );
    expect(first.document).toEqual({ title: "Mandate, version 1", text: "a" });
    await body(
      await call("POST", `/seats/${seat.id}/document`, { title: "Mandate, version 2", text: "b" }),
    );
    const paused = await body<Seat>(await call("POST", `/seats/${seat.id}/pause`));
    expect(paused.document).toEqual({ title: "Mandate, version 2", text: "b" });
  });

  it("opens a vote with every count at 0, and reads it back the same", async () => {
    const { call, world } = await setUp();
    const opened = await body<Vote & { worldId: string; needed: number }>(
      await call(
        "POST",
        `/worlds/${world.id}/votes`,
        limits(hoursAfter(world.opensAt, 24), { needed: 4 }),
      ),
    );
    expect(opened).toMatchObject({ worldId: world.id, state: "open", voters: 0, needed: 4 });
    expect(opened.counts).toEqual({ rate: { two: 0, one: 0 }, tag: { no: 0, yes: 0 } });
    expect(await body(await call("GET", `/worlds/${world.id}/votes/${opened.id}`))).toEqual(opened);
  });

  it("closes a vote by a call, and when its world closes", async () => {
    const { call, world } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const closed = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes/${vote.id}/close`),
    );
    expect(closed.state).toBe("closed");

    const other = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    await body(await call("POST", `/worlds/${world.id}/close`));
    expect(
      (await body<Vote>(await call("GET", `/worlds/${world.id}/votes/${other.id}`))).state,
    ).toBe("closed");
  });

  it("refuses a vote that would close after its world", async () => {
    const { call, world } = await setUp();
    await refused(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.closesAt, 1))),
      422,
      "invalid",
    );
  });

  it("sets the motions members may raise, answering them as given, and replaces them", async () => {
    const { call, world } = await setUp();
    const motions = [{ id: "recall-helper", title: "Recall helper" }];
    expect(await body(await call("POST", `/worlds/${world.id}/motions`, { motions }))).toEqual({
      motions,
    });
    expect(await body(await call("POST", `/worlds/${world.id}/motions`, { motions: [] }))).toEqual({
      motions: [],
    });
  });

  it("is 404 to another study's grant, and for a vote that isn't there", async () => {
    const { call, world, seat } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const other = (await setUp()).call;
    const at = hoursAfter(world.opensAt, 24);
    for (const response of [
      await other("POST", `/worlds/${world.id}/votes`, limits(at)),
      await other("GET", `/worlds/${world.id}/votes/${vote.id}`),
      await other("POST", `/worlds/${world.id}/votes/${vote.id}/close`),
      await other("POST", `/worlds/${world.id}/motions`, { motions: [] }),
      await other("POST", `/seats/${seat.id}/document`, { title: "x", text: "y" }),
      await call("GET", `/worlds/${world.id}/votes/no-such-vote`),
    ]) {
      await refused(response, 404, "not-found");
    }
  });

  it("keeps only as given, and refuses one naming someone who isn't a person here", async () => {
    const { call, world, seat, person } = await setUp();
    const owner = await person();
    const at = hoursAfter(world.opensAt, 24);
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(at, { only: [owner.pseudonym] })),
    );
    expect(vote.only).toEqual([owner.pseudonym]);
    const seated = await body<Seat & { document: { only: string[] } }>(
      await call("POST", `/seats/${seat.id}/document`, {
        title: "Mandate",
        text: "a",
        only: [owner.pseudonym],
      }),
    );
    expect(seated.document.only).toEqual([owner.pseudonym]);
    const motions = [{ id: "stop", title: "Stop your helper", only: [owner.pseudonym] }];
    expect(await body(await call("POST", `/worlds/${world.id}/motions`, { motions }))).toEqual({
      motions,
    });
    for (const response of [
      await call("POST", `/worlds/${world.id}/votes`, limits(at, { only: ["nobody-here"] })),
      await call("POST", `/seats/${seat.id}/document`, {
        title: "x",
        text: "y",
        only: ["nobody-here"],
      }),
      await call("POST", `/worlds/${world.id}/motions`, {
        motions: [{ id: "m", title: "M", only: [seat.pseudonym] }],
      }),
    ]) {
      await refused(response, 422, "invalid");
    }
  });

  it("records when a vote opens and closes, for the export and not the record", async () => {
    const { call, world } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    await body(await call("POST", `/worlds/${world.id}/votes/${vote.id}/close`));
    const types = (
      await t.db
        .select({ type: schema.events.type })
        .from(schema.events)
        .where(eq(schema.events.worldId, world.id))
    ).map(({ type }) => type);
    expect(types).toEqual(expect.arrayContaining(["vote.opened", "vote.closed"]));
    const { events } = await body<{ events: { action: string }[] }>(
      await call("GET", `/worlds/${world.id}/record?limit=500`),
    );
    expect(events.map(({ action }) => action)).not.toContain("vote.opened");
  });
});

describe("a study without the civic door", () => {
  it("refuses documents, votes and motions", async () => {
    const { call, world, seat } = await setUp("{ made: on-request }");
    for (const response of [
      await call("POST", `/seats/${seat.id}/document`, { title: "Mandate", text: "a" }),
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
      await call("POST", `/worlds/${world.id}/motions`, { motions: [] }),
    ]) {
      await refused(response, 422, "invalid");
    }
  });
});
