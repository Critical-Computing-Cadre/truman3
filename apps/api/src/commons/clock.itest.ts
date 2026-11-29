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
