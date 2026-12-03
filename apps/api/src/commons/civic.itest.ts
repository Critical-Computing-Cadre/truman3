import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { exportStudy } from "@truman3/study-export";
import { deleteParticipant } from "@truman3/study-import";
import { parse } from "csv-parse/sync";
import { desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/**
 * The civic door (ADR 122): documents on seats, votes, and motions, which people in a made world
 * read, vote in, and raise. The tests follow the Long Commons contract's civic section.
 */

let t: CommonsTest;
const storage = createStorage(storageConfigFromEnv());
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  storage.close();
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
  about?: string;
};

type CommunityView = {
  name: string;
  residents: { username: string }[];
  votes: { id: string; state: string; mine: Record<string, string>; counts?: object }[];
  motions: { id: string }[];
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
  /** Someone who joins the world, with their pseudonym, and a way to call the site as them. */
  const person = async () => {
    const someone = await t.person(lab.slug, code);
    const [newest] = await t.db
      .select({ participantId: schema.worldMemberships.participantId })
      .from(schema.worldMemberships)
      .where(eq(schema.worldMemberships.worldId, world.id))
      .orderBy(desc(schema.worldMemberships.joinedAt))
      .limit(1);
    const send = (method: string, url: string, payload?: object) =>
      t.app.request(url, {
        method,
        headers: { "content-type": "application/json", cookie: someone.cookie },
        ...(payload
          ? {
              body: JSON.stringify({
                clientEventId: crypto.randomUUID(),
                occurredAt: t.now().toISOString(),
                ...payload,
              }),
            }
          : {}),
      });
    const choose = (voteId: string, itemId: string, choiceId: string) =>
      send("POST", `/votes/${voteId}/choose`, { itemId, choiceId });
    const raise = (motionId: string) => send("POST", `/motions/${motionId}/raise`, {});
    const community = async () =>
      (await body<CommunityView>(await send("GET", "/community"))) as CommunityView;
    return {
      ...someone,
      pseudonym: newest?.participantId as string,
      send,
      choose,
      raise,
      community,
    };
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

  it("refuses a vote that has already closed when it's opened", async () => {
    const { call, world } = await setUp();
    await refused(
      await call(
        "POST",
        `/worlds/${world.id}/votes`,
        limits(new Date(t.now().getTime() - HOUR).toISOString()),
      ),
      422,
      "invalid",
    );
  });

  it("refuses a vote about someone who isn't in the world, and takes one about a resident or a person", async () => {
    const { call, world, seat, person } = await setUp();
    const someone = await person();
    const closes = hoursAfter(world.opensAt, 24);
    await refused(
      await call(
        "POST",
        `/worlds/${world.id}/votes`,
        limits(closes, { about: "01a22584-f0d1-79ab-bc88-456a35e24695" }),
      ),
      422,
      "invalid",
    );
    for (const about of [seat.pseudonym, someone.pseudonym]) {
      const vote = await body<Vote>(
        await call("POST", `/worlds/${world.id}/votes`, limits(closes, { about })),
      );
      expect(vote.about).toBe(about);
    }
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

  it("records a vote closing once, when two calls close it at the same time", async () => {
    const { call, world } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const closes = await Promise.all(
      Array.from({ length: 5 }, () => call("POST", `/worlds/${world.id}/votes/${vote.id}/close`)),
    );
    expect(closes.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200]);
    const closed = await t.db
      .select({ type: schema.events.type })
      .from(schema.events)
      .where(eq(schema.events.worldId, world.id));
    expect(closed.filter(({ type }) => type === "vote.closed")).toHaveLength(1);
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

describe("people voting and raising motions", () => {
  type Event = {
    action: string;
    class: string;
    actor: { pseudonym: string; kind: string };
    target?: { type: string; id: string };
    payload: Record<string, unknown>;
  };
  const recordOf = async (call: Awaited<ReturnType<typeof setUp>>["call"], worldId: string) =>
    (await body<{ events: Event[] }>(await call("GET", `/worlds/${worldId}/record?limit=500`)))
      .events;
  const readVote = async (
    call: Awaited<ReturnType<typeof setUp>>["call"],
    worldId: string,
    id: string,
  ) => body<Vote>(await call("GET", `/worlds/${worldId}/votes/${id}`));

  it("counts each person's latest choice, and records each choice", async () => {
    const { call, world, person } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const a = await person();
    const b = await person();
    expect((await a.choose(vote.id, "rate", "one")).status).toBe(200);
    expect((await a.choose(vote.id, "tag", "yes")).status).toBe(200);
    expect((await b.choose(vote.id, "rate", "one")).status).toBe(200);
    let read = await readVote(call, world.id, vote.id);
    expect(read.voters).toBe(2);
    expect(read.counts).toEqual({ rate: { two: 0, one: 2 }, tag: { no: 0, yes: 1 } });
    expect((await b.choose(vote.id, "rate", "two")).status).toBe(200);
    read = await readVote(call, world.id, vote.id);
    expect(read.voters).toBe(2);
    expect(read.counts.rate).toEqual({ two: 1, one: 1 });

    const cast = (await recordOf(call, world.id)).filter((event) => event.class === "vote");
    expect(cast[0]).toMatchObject({
      action: "vote.cast",
      actor: { pseudonym: a.pseudonym, kind: "participant" },
      target: { type: "vote", id: vote.id },
      payload: { voteId: vote.id, itemId: "rate", choiceId: "one" },
    });
  });

  it("refuses a choice or item the vote doesn't have, and counts nothing", async () => {
    const { call, world, person } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const a = await person();
    expect((await a.choose(vote.id, "rate", "ten")).status).toBe(422);
    expect((await a.choose(vote.id, "colour", "one")).status).toBe(422);
    expect((await readVote(call, world.id, vote.id)).voters).toBe(0);
  });

  it("never lets a resident vote or raise a motion", async () => {
    const { call, world, seat } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    await body(
      await call("POST", `/worlds/${world.id}/motions`, { motions: [{ id: "m", title: "M" }] }),
    );
    const catalog = await body<{ kind: string; class: string; name: string }[]>(
      await call("GET", `/seats/${seat.id}/catalog`),
    );
    expect(catalog.filter((entry) => entry.kind === "act" && entry.class === "vote")).toEqual([]);
    expect(catalog.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["read_votes", "read_profile"]),
    );
    for (const [action, input] of [
      ["cast_vote", { vote: vote.id, item: "rate", choice: "one" }],
      ["raise_motion", { motion: "m" }],
    ] as const) {
      const acted = await call("POST", `/seats/${seat.id}/act`, {
        action,
        input,
        clientId: `client-civic-${action}`,
      });
      expect(acted.status).toBeGreaterThanOrEqual(400);
    }
    expect((await readVote(call, world.id, vote.id)).voters).toBe(0);
  });

  it("refuses a choice once the vote is closed, by a call or by the clock, and then shows its counts", async () => {
    const { call, world, person } = await setUp();
    const a = await person();
    const byCall = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    expect((await a.choose(byCall.id, "rate", "one")).status).toBe(200);
    await body(await call("POST", `/worlds/${world.id}/votes/${byCall.id}/close`));
    expect((await a.choose(byCall.id, "rate", "two")).status).toBe(409);
    expect(await readVote(call, world.id, byCall.id)).toMatchObject({ state: "closed", voters: 1 });

    const byClock = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 1))),
    );
    expect((await a.community()).votes.find(({ id }) => id === byClock.id)?.counts).toBeUndefined();
    t.setNow(new Date(Date.parse(world.opensAt) + 2 * HOUR));
    expect((await a.choose(byClock.id, "rate", "one")).status).toBe(409);
    const seen = (await a.community()).votes.find(({ id }) => id === byClock.id);
    expect(seen?.state).toBe("closed");
    expect(seen?.counts).toEqual({ rate: { two: 0, one: 0 }, tag: { no: 0, yes: 0 } });
  });

  it("raises a motion once on the list, and records it, and refuses one that isn't", async () => {
    const { call, world, person } = await setUp();
    const a = await person();
    await body(
      await call("POST", `/worlds/${world.id}/motions`, {
        motions: [{ id: "recall-helper", title: "Recall helper" }],
      }),
    );
    expect((await a.raise("recall-helper")).status).toBe(200);
    const raised = (await recordOf(call, world.id)).filter(({ payload }) => payload.motionId);
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({
      class: "vote",
      actor: { pseudonym: a.pseudonym, kind: "participant" },
      payload: { motionId: "recall-helper" },
      target: { type: "motion", id: "recall-helper" },
    });
    await body(await call("POST", `/worlds/${world.id}/motions`, { motions: [] }));
    expect((await a.raise("recall-helper")).status).toBe(404);
  });

  it("keeps a vote or a motion with only to the people named, and shows nothing of it to others", async () => {
    const { call, world, person } = await setUp();
    const owner = await person();
    const other = await person();
    const vote = await body<Vote>(
      await call(
        "POST",
        `/worlds/${world.id}/votes`,
        limits(hoursAfter(world.opensAt, 24), { only: [owner.pseudonym] }),
      ),
    );
    expect((await other.choose(vote.id, "rate", "one")).status).toBe(404);
    expect((await other.community()).votes).toEqual([]);
    expect((await owner.choose(vote.id, "rate", "one")).status).toBe(200);
    expect((await readVote(call, world.id, vote.id)).counts.rate).toEqual({ two: 0, one: 1 });

    await body(
      await call("POST", `/worlds/${world.id}/motions`, {
        motions: [{ id: "stop-helper", title: "Stop your helper", only: [owner.pseudonym] }],
      }),
    );
    expect((await other.community()).motions).toEqual([]);
    expect((await other.raise("stop-helper")).status).toBe(404);
    expect((await owner.raise("stop-helper")).status).toBe(200);
    const raised = (await recordOf(call, world.id)).filter(
      ({ target }) => target?.type === "motion",
    );
    expect(raised.map(({ actor }) => actor.pseudonym)).toEqual([owner.pseudonym]);
  });

  it("takes a withdrawn person's choices out of the counts, even after the vote has closed", async () => {
    const { call, world, person } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const a = await person();
    const b = await person();
    await a.choose(vote.id, "rate", "one");
    await b.choose(vote.id, "rate", "one");
    await body(await call("POST", `/worlds/${world.id}/votes/${vote.id}/close`));
    await deleteParticipant(t.db, storage, a.pseudonym, "asked to leave", "test");
    expect(await readVote(call, world.id, vote.id)).toMatchObject({
      voters: 1,
      counts: { rate: { two: 0, one: 1 }, tag: { no: 0, yes: 0 } },
    });
  });

  it("keeps one choice when the same person chooses twice at once", async () => {
    const { call, world, person } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const a = await person();
    await Promise.all([a.choose(vote.id, "rate", "one"), a.choose(vote.id, "rate", "two")]);
    const read = await readVote(call, world.id, vote.id);
    expect(read.voters).toBe(1);
    expect((read.counts.rate?.one ?? 0) + (read.counts.rate?.two ?? 0)).toBe(1);
  });

  it("says who a vote is about by name, never by pseudonym", async () => {
    const { call, world, seat, person } = await setUp();
    await body(
      await call(
        "POST",
        `/worlds/${world.id}/votes`,
        limits(hoursAfter(world.opensAt, 24), { about: seat.pseudonym }),
      ),
    );
    const a = await person();
    const [vote] = (await a.community()).votes as { about?: string; aboutName?: string }[];
    expect(vote?.aboutName).toBe("helper");
    expect(vote?.about).toBeUndefined();
    expect(JSON.stringify(await a.community())).not.toContain(seat.pseudonym);
  });

  it("lists the open votes, the residents, and the study's name for the page", async () => {
    const { call, world, person } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const a = await person();
    await a.choose(vote.id, "rate", "one");
    const page = await a.community();
    expect(page.name).toBe("Community");
    expect(page.residents.map(({ username }) => username)).toEqual(["helper"]);
    expect(page.votes).toMatchObject([{ id: vote.id, state: "open", mine: { rate: "one" } }]);
    expect(page.votes[0]?.counts).toBeUndefined();
  });
});

describe("stand-ins, in a simulated world", () => {
  it("vote through their seats, and are refused once the vote has closed", async () => {
    const sim = await createCommonsTest({ simulation: true });
    try {
      const lab = await sim.lab({ worlds: CIVIC });
      const call = sim.commons((await lab.grant()).token);
      await lab.launch();
      const world = await body<World>(
        await call("POST", "/worlds", sim.newWorld(lab.slug, { simulated: true }, 24 * 365)),
      );
      const standIn = await body<Seat>(
        await call("POST", `/worlds/${world.id}/seats`, {
          username: "neighbour",
          kind: "stand-in",
        }),
      );
      const catalog = await body<{ kind: string; class: string }[]>(
        await call("GET", `/seats/${standIn.id}/catalog`),
      );
      expect(catalog.some((entry) => entry.kind === "act" && entry.class === "vote")).toBe(true);
      const vote = await body<Vote>(
        await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
      );
      // It opened at the world's time, not the real one, so who has seen it is told right.
      const [stored] = await sim.db
        .select({ createdAt: schema.worldVotes.createdAt })
        .from(schema.worldVotes)
        .where(eq(schema.worldVotes.id, vote.id));
      expect(stored?.createdAt.toISOString()).toBe(new Date(world.opensAt).toISOString());
      const act = (clientId: string) =>
        call("POST", `/seats/${standIn.id}/act`, {
          action: "cast_vote",
          input: { vote: vote.id, item: "rate", choice: "one" },
          clientId,
        });
      expect((await act("client-9002")).status).toBe(200);
      expect(
        (await body<Vote>(await call("GET", `/worlds/${world.id}/votes/${vote.id}`))).counts.rate,
      ).toEqual({ two: 0, one: 1 });
      await body(
        await call("POST", `/worlds/${world.id}/clock`, { to: hoursAfter(world.opensAt, 24) }),
      );
      expect(
        (await body<Vote>(await call("GET", `/worlds/${world.id}/votes/${vote.id}`))).state,
      ).toBe("closed");
      await refused(await act("client-9003"), 409, "vote-closed");
    } finally {
      await sim.destroy();
    }
  });
});

describe("a resident's profile", () => {
  type Profile = {
    document?: { title: string; text: string };
    motions?: { id: string; title: string }[];
  };

  it("shows its mandate to the people it's for and to nobody else, here and through a look", async () => {
    const { call, seat, person } = await setUp();
    const owner = await person();
    const other = await person();
    await body(
      await call("POST", `/seats/${seat.id}/document`, {
        title: "Mandate",
        text: "Post once a day.",
        only: [owner.pseudonym],
      }),
    );
    expect((await body<Profile>(await owner.send("GET", "/actors/helper"))).document).toEqual({
      title: "Mandate",
      text: "Post once a day.",
    });
    expect(
      (await body<Profile>(await other.send("GET", "/actors/helper"))).document,
    ).toBeUndefined();
    const looked = await body<{ result: Profile }>(
      await call("POST", `/seats/${seat.id}/look`, {
        action: "read_profile",
        input: { username: "helper" },
      }),
    );
    expect(looked.result.document).toBeUndefined();

    await body(
      await call("POST", `/seats/${seat.id}/document`, { title: "Mandate", text: "For all" }),
    );
    expect((await body<Profile>(await other.send("GET", "/actors/helper"))).document).toEqual({
      title: "Mandate",
      text: "For all",
    });
  });

  it("offers the motions about it", async () => {
    const { call, world, seat, person } = await setUp();
    const a = await person();
    await body(
      await call("POST", `/worlds/${world.id}/motions`, {
        motions: [
          { id: "recall-helper", title: "Recall helper", about: seat.pseudonym },
          { id: "other", title: "Something else" },
        ],
      }),
    );
    expect((await body<Profile>(await a.send("GET", "/actors/helper"))).motions).toEqual([
      { id: "recall-helper", title: "Recall helper" },
    ]);
    // A motion about someone is on their profile, and not the page's list.
    expect((await a.community()).motions).toEqual([{ id: "other", title: "Something else" }]);
  });
});

describe("in the export", () => {
  it("has each vote and its counts, each latest choice, and each motion raised", async () => {
    const { lab, call, world, person } = await setUp();
    const vote = await body<Vote>(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    await body(
      await call("POST", `/worlds/${world.id}/motions`, {
        motions: [{ id: "recall", title: "Recall" }],
      }),
    );
    const a = await person();
    await a.choose(vote.id, "rate", "two");
    await a.choose(vote.id, "rate", "one");
    await a.raise("recall");

    const folder = mkdtempSync(path.join(tmpdir(), "truman-civic-export-"));
    await exportStudy(t.db, lab.slug, folder);
    const read = (file: string) =>
      parse(readFileSync(path.join(folder, file), "utf8"), { columns: true }) as Record<
        string,
        string
      >[];
    const votes = read("votes.csv");
    const choices = read("vote_choices.csv");
    const motions = read("motions.csv");
    rmSync(folder, { recursive: true, force: true });

    expect(votes).toMatchObject([
      { vote_id: vote.id, title: "Limits for helper", state: "open", voters: "1" },
    ]);
    expect(JSON.parse(votes[0]?.counts ?? "{}")).toEqual({
      rate: { two: 0, one: 1 },
      tag: { no: 0, yes: 0 },
    });
    expect(choices).toMatchObject([
      { vote_id: vote.id, participant_id: a.pseudonym, item: "rate", choice: "one" },
    ]);
    expect(motions).toMatchObject([{ motion: "recall", participant_id: a.pseudonym }]);
  });
});

describe("telling people a vote has opened", () => {
  type Item = { type: string; targetKind: string; targetName: string; unread: boolean };
  const notifications = async (
    someone: Awaited<ReturnType<Awaited<ReturnType<typeof setUp>>["person"]>>,
  ) =>
    (await body<{ notifications: Item[] }>(await someone.send("GET", "/notifications")))
      .notifications;

  it("tells each person a vote is for, and nobody else", async () => {
    const { call, world, person } = await setUp();
    const owner = await person();
    const other = await person();
    await body(
      await call(
        "POST",
        `/worlds/${world.id}/votes`,
        limits(hoursAfter(world.opensAt, 24), { only: [owner.pseudonym] }),
      ),
    );
    expect((await notifications(owner)).filter(({ type }) => type === "vote")).toMatchObject([
      { targetKind: "vote", targetName: "Limits for helper", unread: true },
    ]);
    expect((await notifications(other)).filter(({ type }) => type === "vote")).toEqual([]);
    // The unread badge counts it too.
    const unread = async (someone: typeof owner) =>
      (await body<{ unreadNotifications: number }>(await someone.send("GET", "/me")))
        .unreadNotifications;
    expect(await unread(owner)).toBe(1);
    expect(await unread(other)).toBe(0);
  });

  it("doesn't tell a resident, which can't vote", async () => {
    const { call, world, seat } = await setUp();
    await body(
      await call("POST", `/worlds/${world.id}/votes`, limits(hoursAfter(world.opensAt, 24))),
    );
    const looked = await body<object>(
      await call("POST", `/seats/${seat.id}/look`, { action: "read_notifications", input: {} }),
    );
    expect(JSON.stringify(looked)).not.toContain('"type":"vote"');
  });
});

describe("the participant app's flow", () => {
  it("names the Community page when the study has the door, and has none otherwise", async () => {
    const { person } = await setUp("{ made: on-request, civic: true, communityPage: Council }");
    const a = await person();
    expect(
      (await body<{ site: { community: string | null } }>(await a.send("GET", "/me/flow"))).site
        .community,
    ).toBe("Council");
    const off = await setUp("{ made: on-request }");
    const b = await off.person();
    expect(
      (await body<{ site: { community: string | null } }>(await b.send("GET", "/me/flow"))).site
        .community,
    ).toBeNull();
  });
});
