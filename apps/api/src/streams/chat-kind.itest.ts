import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { recordEvent, schema } from "@truman3/db";
import { exportStudy } from "@truman3/study-export";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** A chat line is its own kind of content, and stays out of everything a post or comment is in. */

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

async function setUp() {
  const { slug, versionId } = await t.study();
  const someone = await t.person(slug);
  const context = await someone.context();
  const [stream] = (await t.contentOf(versionId)).filter(({ stream }) => stream !== null);
  const line = (parentId: string | null) =>
    t.db
      .insert(schema.content)
      .values({
        studyVersionId: versionId,
        worldId: context.worldId,
        authorActorId: context.actorId,
        kind: "chat",
        body: "a line in chat",
        parentId,
        visibleAt: t.now(),
      })
      .returning();
  return { slug, versionId, someone, context, streamId: stream?.id as string, line };
}

describe("a chat line", () => {
  it("has the stream as its parent, and can't be without one", async () => {
    const { streamId, line } = await setUp();
    const [made] = await line(streamId);
    expect(made).toMatchObject({ kind: "chat", parentId: streamId });
    await expect(line(null)).rejects.toThrow();
  });

  it("isn't in the feed or on a profile, and can't be liked or replied to", async () => {
    const { someone, streamId, line } = await setUp();
    const [made] = await line(streamId);
    const me = await someone.get<{ username: string }>("/me");
    expect(JSON.stringify(await someone.get("/feed"))).not.toContain("a line in chat");
    expect(JSON.stringify(await someone.get(`/actors/${me.username}`))).not.toContain(
      "a line in chat",
    );
    for (const [url, body] of [
      [`/content/${made?.id}/like`, { active: true }],
      [`/content/${made?.id}/comments`, { body: "a reply" }],
      [`/content/${made?.id}/flag`, { active: true }],
    ] as const) {
      expect([403, 404]).toContain((await someone.post(url, body)).status);
    }
  });

  it("isn't counted as a comment in the export's summary", async () => {
    const { slug, context, streamId, line } = await setUp();
    const [made] = await line(streamId);
    await recordEvent(t.db, {
      type: "content.created",
      payload: { kind: "chat", secondsIn: 730 },
      worldId: context.worldId,
      studyVersionId: context.studyVersionId,
      participantId: context.participantId,
      conditionId: context.conditionId,
      actorId: context.actorId,
      targetContentId: made?.id as string,
      source: "participant",
      occurredAt: t.now(),
    });
    const folder = mkdtempSync(path.join(tmpdir(), "truman-chat-export-"));
    dirs.push(folder);
    await exportStudy(t.db, slug, folder);
    const [header, row] = readFileSync(path.join(folder, "summary.csv"), "utf8").trim().split("\n");
    const column = (name: string) =>
      (row as string).split(",")[(header as string).split(",").indexOf(name)];
    expect(column("comments_created")).toBe("0");
    expect(column("posts_created")).toBe("0");
  });

  it("comes from chat.csv as a row under its stream, timed in the stream's own seconds", async () => {
    const { versionId } = await t.study({
      chat: "id,stream,actor,seconds,text\nhi,launch,ben,12.5,hello chat\n,launch,ann,1:05,welcome in\n",
    });
    const rows = await t.contentOf(versionId);
    const launch = rows.find(({ sourceRef }) => sourceRef === "launch");
    const lines = rows
      .filter(({ kind }) => kind === "chat")
      .sort((a, b) => (a.offsetMs ?? 0) - (b.offsetMs ?? 0));
    expect(lines).toMatchObject([
      { body: "hello chat", parentId: launch?.id, offsetMs: 12500, sourceRef: "hi", worldId: null },
      { body: "welcome in", parentId: launch?.id, offsetMs: 65000 },
    ]);
  });
});
