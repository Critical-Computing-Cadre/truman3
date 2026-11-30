import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportStudy } from "@truman3/study-export";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** The export's two chat sheets: what was said in a world, and what went by while someone was there. */

let t: StreamsTest;
const dirs: string[] = [];
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const SECOND = 1 / 60;

// They arrive 720 seconds into the launch stream, stay until 770, and come back from 900 to 910.
const CHAT = [
  "id,stream,actor,seconds,text,condition,removed_at",
  "early,launch,ann,600,long before,,",
  "gone-before,launch,cal,695,removed before they came,,705",
  "recent,launch,ann,700,just before,,",
  "only-a,launch,ann,725,for a,a,",
  "only-b,launch,ann,726,for b,b,",
  "rude,launch,ben,728,something rude,,",
  "ben-early,launch,ben,729,ben before his timeout,,",
  "gone-during,launch,cal,730,removed while they watched,,740",
  "ben-during,launch,ben,750,ben during his timeout,,",
  "gone-after,launch,cal,760,removed after they left,,880",
  "between,launch,ann,800,said while they were away,,",
  "back,launch,ann,905,said once they were back,,",
  "other,soon,ben,3,on another stream,,",
  "",
].join("\n");

const BEATS = `beats:
  - { id: hi, when: { participant: chat, nth: 0 }, do: { action: comment, actor: cal, on: trigger, text: welcome } }
  - { id: remove, when: { stream: launch, seconds: 735 }, do: { action: remove, actor: ann, on: { post: rude } } }
  - { id: slow, when: { stream: launch, seconds: 300 }, do: { action: slow, actor: ann, on: trigger, every: 20 } }
  - { id: ben-out, when: { stream: launch, seconds: 745 }, do: { action: timeout, actor: ann, who: ben, for: 30 } }
`;

/** A CSV as objects. None of these cells has a comma in it. */
function sheet(folder: string, name: string) {
  const [header, ...rows] = readFileSync(path.join(folder, name), "utf8").trim().split("\n");
  const columns = (header as string).split(",");
  return rows.map((row) => {
    const cells = row.split(",");
    return Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? ""]));
  });
}

async function exported(slug: string) {
  const folder = mkdtempSync(path.join(tmpdir(), "truman-chat-export-"));
  dirs.push(folder);
  const result = await exportStudy(t.db, slug, folder);
  return { folder, files: result.status === "exported" ? result.files : [] };
}

describe("chat in the export", () => {
  it("has what was said in a world, and what went by in each spell of being there", async () => {
    const { slug } = await t.study({
      arms: "[{ key: a }, { key: b }]",
      chat: CHAT,
      beats: BEATS,
      features: "{ removal: true }",
    });
    const someone = await t.person(slug);
    const context = await someone.context();
    const here = () => someone.post("/streams/ann/here");
    const joined = t.now();
    // 720 to 770, the page asking every five seconds, and they say something at 740.
    for (let at = 720; at <= 770; at += 5) {
      expect((await here()).status).toBe(200);
      if (at === 740) {
        expect((await someone.post("/streams/ann/chat", { text: "hello" })).status).toBe(200);
        // Slow mode refuses a second line straight after, and they send a heart.
        expect((await someone.post("/streams/ann/chat", { text: "again" })).status).toBe(429);
        expect((await someone.post("/streams/ann/heart")).status).toBe(200);
      }
      if (at < 770) {
        t.wait(5 * SECOND);
      }
    }
    // Away until 900, then back until 910.
    t.wait(130 * SECOND);
    const back = t.now();
    await here();
    t.wait(5 * SECOND);
    await here();
    t.wait(5 * SECOND);
    await here();

    const { folder, files } = await exported(slug);
    expect(files).toContain("chat.csv");
    expect(files).toContain("chat_seen.csv");

    const said = sheet(folder, "chat.csv");
    expect(
      said.map(({ participant_id, from, author, seconds_in, text, beat, stream_ref }) => ({
        participant_id,
        from,
        author,
        // A line a beat makes is stamped a few thousandths of a second after the ask that made it.
        seconds_in: String(Math.floor(Number(seconds_in))),
        text,
        beat,
        stream_ref,
      })),
    ).toEqual([
      {
        participant_id: context.participantId,
        from: "participant",
        author: `participant:${context.participantId}`,
        seconds_in: "740",
        text: "hello",
        beat: "",
        stream_ref: "launch",
      },
      {
        participant_id: context.participantId,
        from: "cast",
        author: "cal",
        seconds_in: "745",
        text: "welcome",
        beat: "hi",
        stream_ref: "launch",
      },
    ]);

    const seen = sheet(folder, "chat_seen.csv");
    expect(seen.every(({ participant_id }) => participant_id === context.participantId)).toBe(true);
    const spell = (at: Date) =>
      seen
        .filter(({ joined_at }) => joined_at === at.toISOString())
        .map(({ source_ref, from, author, seconds_in, removed_seconds_in }) =>
          [source_ref || from, author, Math.floor(Number(seconds_in)), removed_seconds_in].join(
            " ",
          ),
        );
    // The first spell: from 30 seconds before they came, for their condition. A line removed
    // before or while they were there says when. Ben's line during his timeout never showed, and
    // what he'd said before it was cleared when it began.
    expect(spell(joined)).toEqual([
      "gone-before cal 695 705",
      "recent ann 700 ",
      `only-${context.conditionKey} ann ${context.conditionKey === "a" ? 725 : 726} `,
      "rude ben 728 735",
      "ben-early ben 729 745",
      "gone-during cal 730 740",
      `participant participant:${context.participantId} 740 `,
      "cast cal 745 ",
      "gone-after cal 760 ",
    ]);
    // The second: nothing from while they were away.
    expect(spell(back)).toEqual(["back ann 905 "]);
    expect(seen).toHaveLength(10);

    const codebook = readFileSync(path.join(folder, "codebook.md"), "utf8");
    for (const word of ["chat.csv", "chat_seen.csv", "stream.hearted", "stream.chat_refused"]) {
      expect(codebook, word).toContain(word);
    }
  });

  it("times a line by the stream's own clock, whatever part of a second they joined at", async () => {
    const { slug } = await t.study({ chat: "stream,actor,seconds,text\nlaunch,ann,725,hi\n" });
    const someone = await t.person(slug);
    // Their visit starts with the stream 720 seconds in. They leave, and come back to it 60.9
    // seconds later, which is partway through a second of the stream.
    await someone.post("/streams/ann/here");
    t.wait(60.9 * SECOND);
    await someone.post("/streams/ann/here");
    t.wait(9.1 * SECOND);
    expect((await someone.post("/streams/ann/chat", { text: "hello" })).status).toBe(200);
    await someone.post("/streams/ann/here");
    const { folder } = await exported(slug);
    expect(sheet(folder, "chat.csv").map(({ seconds_in }) => seconds_in)).toEqual(["790"]);
    expect(
      sheet(folder, "chat_seen.csv").map(({ from, seconds_in }) => `${from} ${seconds_in}`),
    ).toEqual(["participant 790"]);
  });

  it("lists a line pinned long before they joined, since it was still above the chat", async () => {
    const { slug } = await t.study({
      chat: "id,stream,actor,seconds,text\nrules,launch,ann,60,be kind\nlater,launch,ann,722,hi\n",
      beats:
        "beats:\n  - { id: pin, when: { stream: launch, seconds: 100 }, do: { action: pin, actor: ann, on: { post: rules } } }\n",
    });
    const someone = await t.person(slug);
    await someone.post("/streams/ann/here");
    t.wait(5 * SECOND);
    await someone.post("/streams/ann/here");
    const { folder } = await exported(slug);
    expect(
      sheet(folder, "chat_seen.csv").map(
        ({ source_ref, seconds_in, pinned_seconds_in }) =>
          `${source_ref} ${seconds_in} ${pinned_seconds_in}`,
      ),
    ).toEqual(["rules 60 100", "later 722 "]);
  });

  it("isn't written for a study nobody chatted or watched in", async () => {
    const { slug } = await t.study();
    await t.person(slug);
    const { files } = await exported(slug);
    expect(files).not.toContain("chat.csv");
    expect(files).not.toContain("chat_seen.csv");
  });
});
