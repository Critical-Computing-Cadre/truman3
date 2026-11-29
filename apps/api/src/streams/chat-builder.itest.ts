import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** A stream's scripted chat goes through the builder untouched, until it has an editor of its own. */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

const CHAT = [
  "id,stream,actor,seconds,text,condition",
  "hi,launch,ben,12.5,hello chat,a",
  ",launch,ann,65,welcome in,",
  "soon1,soon,ben,3,is this on?,",
  "",
].join("\n");

const chatOf = async (versionId: string) => {
  const rows = await t.contentOf(versionId);
  const refOf = new Map(rows.map(({ id, sourceRef }) => [id, sourceRef]));
  const actors = await t.db
    .select({ id: schema.actors.id, username: schema.actors.username })
    .from(schema.actors)
    .where(eq(schema.actors.studyVersionId, versionId));
  const nameOf = new Map(actors.map(({ id, username }) => [id, username]));
  return rows
    .filter(({ kind }) => kind === "chat")
    .map((row) => ({
      stream: refOf.get(row.parentId as string),
      actor: nameOf.get(row.authorActorId),
      offsetMs: row.offsetMs,
      text: row.body,
      conditions: row.conditions,
    }))
    .sort((a, b) => `${a.stream}${a.offsetMs}`.localeCompare(`${b.stream}${b.offsetMs}`));
};

describe("a stream's chat, in the builder", () => {
  it("is still there, line for line, in a version saved from a draft", async () => {
    const { versionId, admin } = await t.study({ chat: CHAT });
    const before = await chatOf(versionId);
    expect(before).toHaveLength(3);

    const opened = await admin("POST", `/admin/versions/${versionId}/draft`);
    expect(opened.status).toBe(200);
    const { draftId } = (await opened.json()) as { draftId: string };

    // Its lines aren't among the posts the builder lays out.
    const preview = await admin("GET", `/admin/drafts/${draftId}/preview?condition=a&elapsedMs=0`);
    expect(preview.status).toBe(200);
    const laidOut = (await preview.json()) as { items: Record<string, unknown> };
    expect(JSON.stringify(laidOut)).not.toContain("hello chat");

    // A change, so saving makes a new version.
    const [itemId] = Object.keys(laidOut.items);
    const changed = await admin("PATCH", `/admin/drafts/${draftId}/items/${itemId}`, {
      changes: { title: "Launch day, again" },
    });
    expect(changed.status).toBe(200);
    const saved = await admin("POST", `/admin/drafts/${draftId}/freeze`);
    expect(saved.status).toBe(200);
    const [draft] = await t.db
      .select({ versionId: schema.studyDrafts.frozenVersionId })
      .from(schema.studyDrafts)
      .where(eq(schema.studyDrafts.id, draftId));
    expect(draft?.versionId).not.toBe(versionId);
    expect(await chatOf(draft?.versionId as string)).toEqual(before);
  });
});
