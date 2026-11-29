import { expect, test } from "vitest";
import { CommonClass } from "./commons.ts";
import { classOf, EVENT_CLASSES } from "./event-classes.ts";
import { eventPayloadSchemas } from "./events.ts";

test("every event type has a class or is marked left out", () => {
  expect(Object.keys(EVENT_CLASSES).sort()).toEqual(Object.keys(eventPayloadSchemas).sort());
});

test("heartbeats are left out, and a like is a reaction", () => {
  expect(EVENT_CLASSES["session.heartbeat"]).toBeNull();
  expect(EVENT_CLASSES["content.liked"]).toBe("react");
});

test("what was made decides between writing, replying, and messaging", () => {
  expect(classOf("content.created", { kind: "post" })).toBe("write");
  expect(classOf("content.created", { kind: "story" })).toBe("write");
  expect(classOf("content.created", { kind: "comment" })).toBe("reply");
  expect(classOf("content.created", { kind: "message" })).toBe("message");
  expect(classOf("content.poll_voted", {})).toBe("vote");
  expect(classOf("push.sent", {})).toBeNull();
});

test("only the contract's classes are used", () => {
  for (const found of Object.values(EVENT_CLASSES)) {
    if (found !== null) {
      expect(CommonClass.options).toContain(found);
    }
  }
});
