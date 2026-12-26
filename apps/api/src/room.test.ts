import { describe, expect, it } from "vitest";
import { createRoom } from "./room.ts";

describe("room for what the server holds at once", () => {
  it("gives out what there is, and takes it back", () => {
    const room = createRoom({ total: 100, each: 100 });
    const release = room.take("a", 60);
    expect(release).not.toBeNull();
    expect(room.take("b", 60)).toBeNull();
    release?.();
    expect(room.take("b", 60)).not.toBeNull();
  });

  it("keeps one person to their share, and leaves the rest for others", () => {
    const room = createRoom({ total: 100, each: 40 });
    expect(room.take("a", 40)).not.toBeNull();
    expect(room.take("a", 1)).toBeNull();
    expect(room.take("b", 40)).not.toBeNull();
  });

  it("gives back once, however often it's asked to", () => {
    const room = createRoom({ total: 100, each: 100 });
    const release = room.take("a", 50);
    room.take("b", 50);
    release?.();
    release?.();
    expect(room.held()).toBe(50);
  });
});
