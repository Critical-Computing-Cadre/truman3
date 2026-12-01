import { describe, expect, it } from "vitest";
import { describeAdded } from "./added.ts";

describe("what an upload added", () => {
  it("names each kind, one and many", () => {
    expect(describeAdded({ actor: 2, post: 1 })).toBe("2 people, and 1 post");
    expect(describeAdded({})).toBe("nothing");
  });

  it("counts the study's own watched items", () => {
    expect(describeAdded({ watched: 1 })).toBe("1 watched item");
    expect(describeAdded({ post: 1, watched: 2 })).toBe("1 post, and 2 watched items");
  });
});
