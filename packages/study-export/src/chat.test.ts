import { describe, expect, it } from "vitest";
import { type ChatNote, type ChatRow, linesSeen, removedAt } from "./chat.ts";

// A stream that began at noon. Someone joined 100 seconds in and left at 200.
const start = new Date("2027-01-01T12:00:00Z").getTime();
const at = (secondsIn: number) => new Date(start + secondsIn * 1000);
const spell = { actorId: "viewer", joinedAt: at(100), lastSeenAt: at(200) };

const scripted = (id: string, secondsIn: number, more: Partial<ChatRow> = {}): ChatRow => ({
  id,
  sourceRef: id,
  worldId: null,
  authorActorId: "cast-1",
  offsetMs: secondsIn * 1000,
  removedOffsetMs: null,
  visibleAt: null,
  conditions: [],
  ...more,
});
const saidLine = (id: string, secondsIn: number, authorActorId = "viewer"): ChatRow => ({
  id,
  sourceRef: null,
  worldId: "world",
  authorActorId,
  offsetMs: null,
  removedOffsetMs: null,
  visibleAt: at(secondsIn),
  conditions: [],
});
const note = (more: Partial<ChatNote> & Pick<ChatNote, "type" | "dueAt">): ChatNote => ({
  targetContentId: null,
  targetActorId: null,
  amountMs: null,
  ...more,
});
const seen = (
  given: { scripted?: ChatRow[]; said?: ChatRow[]; notes?: ChatNote[]; condition?: string },
  who = spell,
) =>
  linesSeen(who, {
    startMs: start,
    scripted: given.scripted ?? [],
    said: given.said ?? [],
    notes: given.notes ?? [],
    condition: given.condition ?? "control",
  }).map(({ line, secondsIn, removedSecondsIn }) => [line.id, secondsIn, removedSecondsIn]);

describe("the lines that went by in a spell", () => {
  it("has scripted lines from 30 seconds before they joined until they left", () => {
    expect(
      seen({
        scripted: [
          scripted("long-before", 69.9),
          scripted("just-before", 70),
          scripted("during", 150),
          scripted("as-they-left", 200),
          scripted("after", 200.1),
        ],
      }),
    ).toEqual([
      ["just-before", 70, null],
      ["during", 150, null],
      ["as-they-left", 200, null],
    ]);
  });

  it("has only the lines for their condition, and those for every condition", () => {
    expect(
      seen({
        condition: "harsh",
        scripted: [
          scripted("everyone", 110),
          scripted("theirs", 120, { conditions: ["harsh", "other"] }),
          scripted("not-theirs", 130, { conditions: ["control"] }),
        ],
      }).map(([id]) => id),
    ).toEqual(["everyone", "theirs"]);
  });

  it("has what was said in their world in that time, in order with the scripted lines", () => {
    expect(
      seen({
        scripted: [scripted("b", 150)],
        said: [saidLine("c", 150.5), saidLine("a", 120.25), saidLine("too-late", 260)],
      }),
    ).toEqual([
      ["a", 120.25, null],
      ["b", 150, null],
      ["c", 150.5, null],
    ]);
  });

  it("says when a line was removed, if that was before they left", () => {
    expect(
      seen({
        scripted: [
          scripted("gone-before-they-came", 80, { removedOffsetMs: 90_000 }),
          scripted("gone-while-there", 110, { removedOffsetMs: 130_000 }),
          scripted("gone-after-they-left", 120, { removedOffsetMs: 201_000 }),
        ],
        said: [saidLine("by-a-moderator", 140), saidLine("removed-later", 150)],
        notes: [
          note({ type: "remove", targetContentId: "by-a-moderator", dueAt: at(160) }),
          note({ type: "remove", targetContentId: "removed-later", dueAt: at(230) }),
        ],
      }),
    ).toEqual([
      ["gone-before-they-came", 80, 90],
      ["gone-while-there", 110, 130],
      ["gone-after-they-left", 120, null],
      ["by-a-moderator", 140, 160],
      ["removed-later", 150, null],
    ]);
  });

  it("leaves out what someone in the cast would have said while timed out", () => {
    expect(
      seen({
        scripted: [
          scripted("before", 110),
          scripted("during", 130),
          scripted("another-speaker", 135, { authorActorId: "cast-2" }),
          scripted("after", 180.5),
        ],
        notes: [
          note({ type: "timeout", targetActorId: "cast-1", amountMs: 60_000, dueAt: at(120) }),
        ],
      }),
    ).toEqual([
      // A timeout takes what they'd already said out of chat.
      ["before", 110, 120],
      ["another-speaker", 135, null],
      ["after", 180.5, null],
    ]);
  });

  it("keeps their own lines when it's they who were timed out", () => {
    expect(
      seen({
        said: [saidLine("mine", 110)],
        notes: [
          note({ type: "timeout", targetActorId: "viewer", amountMs: 60_000, dueAt: at(120) }),
        ],
      }),
    ).toEqual([["mine", 110, null]]);
  });

  describe("a pinned line", () => {
    const pinned = (given: Parameters<typeof seen>[0]) =>
      linesSeen(spell, {
        startMs: start,
        scripted: given.scripted ?? [],
        said: given.said ?? [],
        notes: given.notes ?? [],
        condition: given.condition ?? "control",
      }).map(({ line, secondsIn, pinnedSecondsIn }) => [line.id, secondsIn, pinnedSecondsIn]);
    const pin = (targetContentId: string, secondsIn: number, lastsSeconds: number | null = null) =>
      note({
        type: "pin",
        targetContentId,
        dueAt: at(secondsIn),
        amountMs: lastsSeconds === null ? null : lastsSeconds * 1000,
      });

    it("is there though it was said long before they joined, as it was still pinned", () => {
      expect(pinned({ scripted: [scripted("rules", 10)], notes: [pin("rules", 40)] })).toEqual([
        ["rules", 10, 40],
      ]);
      expect(pinned({ said: [saidLine("mod", 10, "cast-2")], notes: [pin("mod", 40)] })).toEqual([
        ["mod", 10, 40],
      ]);
    });

    it("says when a line they saw go by was pinned, and nothing for one that wasn't", () => {
      expect(
        pinned({
          scripted: [scripted("plain", 120), scripted("kept", 130)],
          notes: [pin("kept", 150)],
        }),
      ).toEqual([
        ["plain", 120, null],
        ["kept", 130, 150],
      ]);
    });

    it("isn't there if its pin had run out before they joined, or came after they left", () => {
      expect(
        pinned({
          scripted: [scripted("ran-out", 10), scripted("later", 20)],
          notes: [pin("ran-out", 40, 60), pin("later", 201)],
        }),
      ).toEqual([]);
      // One that runs out while they're there was up when they joined.
      expect(pinned({ scripted: [scripted("rules", 10)], notes: [pin("rules", 40, 61)] })).toEqual([
        ["rules", 10, 40],
      ]);
    });

    it("isn't there if another line took its place before they joined", () => {
      expect(
        pinned({
          scripted: [scripted("first", 10), scripted("second", 20)],
          notes: [pin("first", 40), pin("second", 90)],
        }),
      ).toEqual([["second", 20, 90]]);
      // Replaced while they were there, both were up.
      expect(
        pinned({
          scripted: [scripted("first", 10), scripted("second", 20)],
          notes: [pin("first", 40), pin("second", 150)],
        }),
      ).toEqual([
        ["first", 10, 40],
        ["second", 20, 150],
      ]);
    });

    it("isn't there if it had been removed before they joined", () => {
      expect(
        pinned({
          scripted: [scripted("gone", 10), scripted("cut", 20, { removedOffsetMs: 50_000 })],
          notes: [
            pin("gone", 40),
            note({ type: "remove", targetContentId: "gone", dueAt: at(60) }),
          ],
        }),
      ).toEqual([]);
      expect(
        pinned({
          scripted: [scripted("cut", 20, { removedOffsetMs: 50_000 })],
          notes: [pin("cut", 40)],
        }),
      ).toEqual([]);
    });

    it("isn't there if it's a line for another condition, or one from another stream", () => {
      expect(
        pinned({
          scripted: [scripted("theirs", 10, { conditions: ["treatment"] })],
          notes: [pin("theirs", 40), pin("elsewhere", 50)],
        }),
      ).toEqual([]);
    });
  });

  it("is empty for a spell with nothing said in it", () => {
    expect(seen({ scripted: [scripted("early", 5)], said: [saidLine("late", 400)] })).toEqual([]);
  });
});

describe("when a line said in a world was removed", () => {
  const now = at(500);

  it("is when the moderator's removal was due", () => {
    expect(
      removedAt("line", [note({ type: "remove", targetContentId: "line", dueAt: at(160) })], now),
    ).toEqual(at(160));
  });

  it("is nothing when it wasn't removed, or another line was", () => {
    expect(removedAt("line", [], now)).toBeNull();
    expect(
      removedAt("line", [note({ type: "remove", targetContentId: "other", dueAt: at(160) })], now),
    ).toBeNull();
    expect(
      removedAt("line", [note({ type: "timeout", targetContentId: "line", dueAt: at(160) })], now),
    ).toBeNull();
  });

  it("is nothing while a removal is still to come", () => {
    expect(
      removedAt("line", [note({ type: "remove", targetContentId: "line", dueAt: at(900) })], now),
    ).toBeNull();
  });

  it("is the first, when it was removed more than once", () => {
    expect(
      removedAt(
        "line",
        [
          note({ type: "remove", targetContentId: "line", dueAt: at(300) }),
          note({ type: "remove", targetContentId: "line", dueAt: at(160) }),
        ],
        now,
      ),
    ).toEqual(at(160));
  });
});
