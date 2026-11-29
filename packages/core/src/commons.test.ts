import { expect, test } from "vitest";
import {
  ActRequest,
  CommonClass,
  MAX_WORLD_VALUES,
  NewSeat,
  NewWorld,
  RecordEvent,
  worldState,
} from "./commons.ts";

/** A fixed moment plus some hours. */
const at = (hours: number) => new Date(Date.UTC(2027, 0, 1) + hours * 60 * 60 * 1000);

const asked = {
  studyVersion: "commons@1",
  arm: "none",
  size: 12,
  opensAt: "2027-01-01T00:00:00Z",
  arrivalsCloseAt: "2027-01-01T12:00:00Z",
  closesAt: "2027-01-04T00:00:00Z",
};

test("a world can't close before it opens", () => {
  const result = NewWorld.safeParse({
    ...asked,
    opensAt: "2027-01-02T00:00:00Z",
    arrivalsCloseAt: "2027-01-02T12:00:00Z",
    closesAt: "2027-01-01T00:00:00Z",
  });
  expect(result.success).toBe(false);
});

test("defaults: no values, not simulated", () => {
  const world = NewWorld.parse(asked);
  expect(world.values).toEqual({});
  expect(world.simulated).toBe(false);
});

const world = {
  opensAt: at(0),
  arrivalsCloseAt: at(12),
  closesAt: at(72),
  pausedAt: null,
  closedAt: null,
  size: 2,
};

test("state follows the clock and the people", () => {
  expect(worldState(world, 0, at(-1))).toBe("planned");
  expect(worldState(world, 1, at(1))).toBe("open");
  expect(worldState(world, 2, at(1))).toBe("running");
  expect(worldState(world, 1, at(13))).toBe("running");
  expect(worldState(world, 1, at(72))).toBe("closed");
});

test("closed wins over paused, and paused over everything else", () => {
  expect(worldState({ ...world, pausedAt: at(1) }, 0, at(2))).toBe("paused");
  expect(worldState({ ...world, pausedAt: at(1), closedAt: at(3) }, 0, at(4))).toBe("closed");
});

test("more than 20 values, or a long one, is refused", () => {
  const many = Object.fromEntries(
    Array.from({ length: MAX_WORLD_VALUES + 1 }, (_, index) => [`name${index}`, "x"]),
  );
  expect(NewWorld.safeParse({ ...asked, values: many }).success).toBe(false);
  expect(NewWorld.safeParse({ ...asked, values: { script: "x".repeat(101) } }).success).toBe(false);
  expect(NewWorld.safeParse({ ...asked, values: { script: "a" } }).success).toBe(true);
});

test("there are twelve classes, and look is one", () => {
  expect(CommonClass.options).toHaveLength(12);
  expect(CommonClass.options).toContain("look");
});

test("an event has no room for an email", () => {
  expect(Object.keys(RecordEvent.shape.actor.shape)).toEqual(["pseudonym", "kind"]);
});

test("a client id shorter than 8 is refused", () => {
  expect(ActRequest.safeParse({ action: "post", input: {}, clientId: "abc" }).success).toBe(false);
  expect(ActRequest.safeParse({ action: "post", input: {}, clientId: "abcd1234" }).success).toBe(
    true,
  );
});

test("a seat needs a username and a kind, and its profile defaults to empty", () => {
  expect(NewSeat.parse({ username: "helper", kind: "resident" }).profile).toEqual({});
  expect(NewSeat.safeParse({ username: "", kind: "resident" }).success).toBe(false);
  expect(NewSeat.safeParse({ username: "helper", kind: "owner" }).success).toBe(false);
});
