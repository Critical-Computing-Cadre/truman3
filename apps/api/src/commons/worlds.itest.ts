import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** Worlds made on request, through a commons grant. ADR 110. */

let t: CommonsTest;
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
});

async function setUp(study?: Parameters<CommonsTest["lab"]>[0]) {
  const lab = await t.lab(study);
  const grant = await lab.grant();
  return { lab, call: t.commons(grant.token) };
}

const refused = async (response: Response, status: number, error: string) => {
  expect(response.status).toBe(status);
  const body = (await response.json()) as { error: string; message: string };
  expect(body.error).toBe(error);
  expect(body.message.length).toBeGreaterThan(0);
  return body.message;
};

describe("making a world", () => {
  it("makes it as asked, and it starts planned", async () => {
    const { lab, call } = await setUp();
    const asked = t.newWorld(lab.slug, { size: 3, values: { script: "a" }, arm: "few" }, 1);
    const response = await call("POST", "/worlds", asked);
    expect(response.status).toBe(200);
    const world = await response.json();
    expect(world).toMatchObject({
      state: "planned",
      people: 0,
      seats: 0,
      arm: "few",
      values: { script: "a" },
      size: 3,
      studyVersion: `${lab.slug}@1`,
      simulated: false,
      opensAt: asked.opensAt,
      arrivalsCloseAt: asked.arrivalsCloseAt,
      closesAt: asked.closesAt,
      now: t.now().toISOString(),
    });

    const read = await call("GET", `/worlds/${(world as { id: string }).id}`);
    expect(await read.json()).toEqual(world);
  });

  it("opens at its time, runs when arrivals close, and closes at its time", async () => {
    const { lab, call } = await setUp();
    const { id } = (await (await call("POST", "/worlds", t.newWorld(lab.slug, {}, 1))).json()) as {
      id: string;
    };
    const state = async () =>
      ((await (await call("GET", `/worlds/${id}`)).json()) as { state: string }).state;
    expect(await state()).toBe("planned");
    t.wait(2);
    expect(await state()).toBe("open");
    t.wait(12);
    expect(await state()).toBe("running");
    t.wait(48);
    expect(await state()).toBe("closed");
    t.wait(-62);
  });

  it("refuses a world that would close before it opens", async () => {
    const { lab, call } = await setUp();
    const asked = t.newWorld(lab.slug);
    await refused(
      await call("POST", "/worlds", { ...asked, closesAt: asked.opensAt, opensAt: asked.closesAt }),
      422,
      "invalid",
    );
  });

  it("refuses an arm the version doesn't have, a version that doesn't exist, and another study", async () => {
    const { lab, call } = await setUp();
    const other = await t.lab();
    expect(
      await refused(
        await call("POST", "/worlds", t.newWorld(lab.slug, { arm: "many" })),
        422,
        "invalid",
      ),
    ).toContain("many");
    await refused(
      await call("POST", "/worlds", t.newWorld(lab.slug, { studyVersion: `${lab.slug}@7` })),
      422,
      "invalid",
    );
    await refused(
      await call("POST", "/worlds", t.newWorld(lab.slug, { studyVersion: lab.slug })),
      422,
      "invalid",
    );
    // Naming another study's version is the one thing that says "wrong study".
    await refused(await call("POST", "/worlds", t.newWorld(other.slug)), 403, "wrong-study");
  });

  it("refuses a study that fills its worlds as people arrive, or has none", async () => {
    const arrival = await setUp({ worlds: "{ size: 2, waitMinutes: 10 }" });
    expect(
      await refused(
        await arrival.call("POST", "/worlds", t.newWorld(arrival.lab.slug)),
        422,
        "invalid",
      ),
    ).toContain("on request");
  });

  it("can't outlast the study's days", async () => {
    const { lab, call } = await setUp({ days: 1 });
    expect(
      await refused(await call("POST", "/worlds", t.newWorld(lab.slug)), 422, "invalid"),
    ).toContain("1 day");
  });

  it("refuses simulated worlds", async () => {
    const { lab, call } = await setUp();
    expect(
      await refused(
        await call("POST", "/worlds", t.newWorld(lab.slug, { simulated: true })),
        422,
        "invalid",
      ),
    ).toContain("simulated");
  });
});

describe("running a world", () => {
  it("pauses, resumes, and closes", async () => {
    const { lab, call } = await setUp();
    const { id } = (await (await call("POST", "/worlds", t.newWorld(lab.slug))).json()) as {
      id: string;
    };
    const after = async (action: string) => {
      const response = await call("POST", `/worlds/${id}/${action}`);
      expect(response.status).toBe(200);
      return ((await response.json()) as { state: string }).state;
    };
    expect(await after("pause")).toBe("paused");
    expect(await after("pause")).toBe("paused");
    expect(await after("resume")).toBe("open");
    expect(await after("close")).toBe("closed");
    expect(await after("close")).toBe("closed");
    await refused(await call("POST", `/worlds/${id}/pause`), 409, "world-closed");
    await refused(await call("POST", `/worlds/${id}/resume`), 409, "world-closed");
  });

  it("answers another study's grant, and a made-up world, the same: 404 not-found", async () => {
    const { lab, call } = await setUp();
    const other = await setUp();
    const { id } = (await (await call("POST", "/worlds", t.newWorld(lab.slug))).json()) as {
      id: string;
    };
    const messages = new Set<string>();
    for (const url of [`/worlds/${id}`, `/worlds/${randomUUID()}`, "/worlds/not-an-id"]) {
      messages.add(await refused(await other.call("GET", url), 404, "not-found"));
    }
    expect(messages.size).toBe(1);
    for (const action of ["pause", "resume", "close"]) {
      await refused(await other.call("POST", `/worlds/${id}/${action}`), 404, "not-found");
    }
    await refused(await t.commons("")("GET", `/worlds/${id}`), 401, "no-grant");
    expect((await call("GET", `/worlds/${id}`)).status).toBe(200);
  });
});
