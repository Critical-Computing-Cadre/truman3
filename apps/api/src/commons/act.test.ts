import { expect, test } from "vitest";
import { refusedBySite } from "./act.ts";

test("input the site can't use is the caller's to fix", () => {
  for (const status of [400, 404, 422]) {
    expect(refusedBySite(status, { error: "No such post." })).toEqual({
      status: 422,
      error: "invalid",
      message: "No such post.",
    });
  }
});

test("what the site doesn't allow is a rule", () => {
  expect(refusedBySite(403, { error: "That's turned off here." })).toMatchObject({
    status: 409,
    error: "rule",
  });
  expect(refusedBySite(409, {})).toMatchObject({ status: 409, error: "rule" });
});

test("the site failing isn't a refusal, so a caller doesn't take it as final", () => {
  expect(() => refusedBySite(500, { error: "Something went wrong." })).toThrow();
  expect(() => refusedBySite(503, {})).toThrow();
});

test("a seat the site no longer knows is gone", () => {
  expect(refusedBySite(401, { error: "Please sign in." })).toMatchObject({
    status: 404,
    error: "not-found",
  });
});
