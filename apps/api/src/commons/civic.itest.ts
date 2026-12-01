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
