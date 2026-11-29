import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, type StreamsTest } from "./testing.ts";

/** A stream's scripted chat in the builder: carried through a draft, and made and changed there. */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

const CHAT = [
  "id,stream,actor,seconds,text,condition,removed_at",
  "hi,launch,ben,12.5,hello chat,a,20",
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
      removedOffsetMs: row.removedOffsetMs,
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
    expect(before.map(({ removedOffsetMs }) => removedOffsetMs)).toEqual([20_000, null, null]);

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

  it("has a stream's lines replaced, not doubled, when chat.csv is uploaded again", async () => {
    const { versionId, admin } = await t.study({ chat: CHAT });
    const { draftId } = (await (
      await admin("POST", `/admin/versions/${versionId}/draft`)
    ).json()) as { draftId: string };
    const upload = (chat: string) => {
      const form = new FormData();
      form.set(
        "file",
        new File([zipSync({ "chat.csv": strToU8(chat) })], "chat.zip", { type: "application/zip" }),
      );
      return t.app.request(`/admin/drafts/${draftId}/sheets`, {
        method: "POST",
        headers: { cookie: t.cookieOf(admin) },
        body: form,
      });
    };
    const again = [
      "stream,actor,seconds,text",
      "launch,ben,5,a new first line",
      "launch,ann,9,and a second",
      "",
    ].join("\n");
    const first = await upload(again);
    expect(first.status, await first.clone().text()).toBe(200);
    expect((await upload(again)).status).toBe(200);
    const saved = await admin("POST", `/admin/drafts/${draftId}/freeze`);
    expect(saved.status).toBe(200);
    const [draft] = await t.db
      .select({ versionId: schema.studyDrafts.frozenVersionId })
      .from(schema.studyDrafts)
      .where(eq(schema.studyDrafts.id, draftId));
    const lines = await chatOf(draft?.versionId as string);
    // The launch stream has the uploaded lines once. The other stream's are as they were.
    expect(lines.filter(({ stream }) => stream === "launch").map(({ text }) => text)).toEqual([
      "a new first line",
      "and a second",
    ]);
    expect(lines.filter(({ stream }) => stream === "soon")).toHaveLength(1);
  });

  /** A draft of a study with chat, and the draft's own IDs for what the tests point at. */
  const drafted = async () => {
    const { versionId, admin } = await t.study({ chat: CHAT });
    const { draftId } = (await (
      await admin("POST", `/admin/versions/${versionId}/draft`)
    ).json()) as { draftId: string };
    const info = (await (await admin("GET", `/admin/drafts/${draftId}`)).json()) as {
      actors: { id: string; username: string }[];
      posts: { id: string; title: string | null }[];
    };
    const post = (title: string) => info.posts.find((item) => item.title === title)?.id as string;
    const actor = (username: string) =>
      info.actors.find((item) => item.username === username)?.id as string;
    const chat = async (postId: string) =>
      (await (await admin("GET", `/admin/drafts/${draftId}/chat/${postId}`)).json()) as {
        stream: { id: string; title: string; videoUrl: string; seconds: number };
        lines: {
          id: string;
          ref: string;
          actorId: string;
          seconds: number;
          text: string;
          removedAt: number | null;
          conditions: string[];
        }[];
      };
    return { draftId, admin, post, actor, chat };
  };

  it("lists a stream's lines by time, with its video", async () => {
    const { post, actor, chat } = await drafted();
    const { stream, lines } = await chat(post("Launch day"));
    expect(stream.title).toBe("Launch day");
    expect(stream.videoUrl).toMatch(/^http:\/\/media\.test\/.+\.mp4$/);
    expect(stream.seconds).toBe(1800);
    expect(lines.map(({ id: _id, ref: _ref, ...line }) => line)).toEqual([
      {
        actorId: actor("ben"),
        seconds: 12.5,
        text: "hello chat",
        removedAt: 20,
        conditions: ["a"],
      },
      { actorId: actor("ann"), seconds: 65, text: "welcome in", removedAt: null, conditions: [] },
    ]);
  });

  it("can have a line added, changed and deleted, and a saved version has what's left", async () => {
    const { draftId, admin, post, actor, chat } = await drafted();
    const streamId = post("Launch day");
    const added = await admin("POST", `/admin/drafts/${draftId}/items`, {
      kind: "chat",
      fields: { streamId, actorId: actor("cal"), seconds: 30, text: "first!", conditions: [] },
    });
    expect(added.status, await added.clone().text()).toBe(200);
    const { id } = (await added.json()) as { id: string };
    expect((await chat(streamId)).lines.map(({ text }) => text)).toEqual([
      "hello chat",
      "first!",
      "welcome in",
    ]);

    const changed = await admin("PATCH", `/admin/drafts/${draftId}/items/${id}`, {
      changes: { text: "first?", seconds: 70, removedAt: 80, actorId: actor("ben") },
    });
    expect(changed.status, await changed.clone().text()).toBe(200);
    const kept = await admin("PATCH", `/admin/drafts/${draftId}/items/${id}`, {
      changes: { removedAt: null },
    });
    expect(kept.status).toBe(200);
    const [, , last] = (await chat(streamId)).lines;
    expect(last).toMatchObject({ text: "first?", seconds: 70, removedAt: null });

    const [first] = (await chat(streamId)).lines;
    expect((await admin("DELETE", `/admin/drafts/${draftId}/items/${first?.id}`)).status).toBe(200);
    expect((await admin("POST", `/admin/drafts/${draftId}/freeze`)).status).toBe(200);
    const [draft] = await t.db
      .select({ versionId: schema.studyDrafts.frozenVersionId })
      .from(schema.studyDrafts)
      .where(eq(schema.studyDrafts.id, draftId));
    const saved = await chatOf(draft?.versionId as string);
    expect(saved.filter(({ stream }) => stream === "launch")).toMatchObject([
      { actor: "ann", offsetMs: 65_000, text: "welcome in" },
      { actor: "ben", offsetMs: 70_000, text: "first?", removedOffsetMs: null },
    ]);
  });

  it("refuses a line on something that isn't a stream, or by someone who isn't in the cast", async () => {
    const { draftId, admin, post, actor } = await drafted();
    const add = (fields: object) =>
      admin("POST", `/admin/drafts/${draftId}/items`, {
        kind: "chat",
        fields: { seconds: 1, text: "hi", conditions: [], ...fields },
      });
    const notAStream = await add({ streamId: actor("ann"), actorId: actor("ann") });
    expect(notAStream.status).toBe(400);
    expect(await notAStream.json()).toEqual({ error: "That post isn't a stream." });
    const nobody = await add({ streamId: post("Launch day"), actorId: post("Launch day") });
    expect(nobody.status).toBe(400);
    expect((await admin("GET", `/admin/drafts/${draftId}/chat/${actor("ann")}`)).status).toBe(404);
  });

  it("refuses a line past the most a stream can have", async () => {
    const { draftId, admin, post, actor, chat } = await drafted();
    const streamId = post("Starting soon");
    const [line] = (await chat(streamId)).lines;
    const [row] = await t.db
      .select()
      .from(schema.draftItems)
      .where(eq(schema.draftItems.id, line?.id as string));
    await t.db.insert(schema.draftItems).values(
      Array.from({ length: 4999 }, (_, index) => ({
        draftId,
        kind: "chat" as const,
        data: { ...(row?.data as object), ref: `filler-${index}` },
        provenance: { origin: "file" },
        position: index + 10,
        updatedBy: row?.updatedBy as string,
      })),
    );
    const over = await admin("POST", `/admin/drafts/${draftId}/items`, {
      kind: "chat",
      fields: { streamId, actorId: actor("ben"), seconds: 9, text: "one more", conditions: [] },
    });
    expect(over.status).toBe(400);
    expect(await over.json()).toEqual({ error: "A stream's chat can have up to 5000 lines." });
  });

  it("loses its lines when its stream's post is deleted", async () => {
    const { draftId, admin, post, chat } = await drafted();
    const streamId = post("Launch day");
    const lines = (await chat(streamId)).lines.map(({ id }) => id);
    const deleted = await admin("DELETE", `/admin/drafts/${draftId}/items/${streamId}`);
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: 3 });
    const left = await t.db
      .select({ id: schema.draftItems.id, deletedAt: schema.draftItems.deletedAt })
      .from(schema.draftItems)
      .where(eq(schema.draftItems.draftId, draftId));
    expect(left.filter(({ id }) => lines.includes(id)).every(({ deletedAt }) => deletedAt)).toBe(
      true,
    );
    // The other stream's line is untouched, and the draft can still be saved.
    expect((await chat(post("Starting soon"))).lines).toHaveLength(1);
  });

  it("says how many lines a stream's chat has, beside its post", async () => {
    const { draftId, admin, post } = await drafted();
    const preview = (await (
      await admin("GET", `/admin/drafts/${draftId}/preview?condition=a&elapsedMs=0`)
    ).json()) as { items: Record<string, { chatLines: number }> };
    expect(preview.items[post("Launch day")]?.chatLines).toBe(2);
    expect(preview.items[post("Starting soon")]?.chatLines).toBe(1);
  });

  const latestChange = async (
    admin: (m: string, u: string) => Response | Promise<Response>,
    draftId: string,
  ) =>
    (
      (await (await admin("GET", `/admin/drafts/${draftId}/changes`)).json()) as {
        changes: { changeId: string }[];
      }
    ).changes[0]?.changeId as string;

  it("gets its lines back when deleting its stream's post is undone", async () => {
    const { draftId, admin, post, chat } = await drafted();
    const streamId = post("Launch day");
    expect((await admin("DELETE", `/admin/drafts/${draftId}/items/${streamId}`)).status).toBe(200);
    const undone = await admin(
      "POST",
      `/admin/drafts/${draftId}/changes/${await latestChange(admin, draftId)}/undo`,
    );
    expect(undone.status, await undone.clone().text()).toBe(200);
    expect((await chat(streamId)).lines.map(({ text }) => text)).toEqual([
      "hello chat",
      "welcome in",
    ]);
  });

  it("gets back the lines an upload of chat.csv replaced, when the upload is undone", async () => {
    const { draftId, admin, post, chat } = await drafted();
    const form = new FormData();
    form.set(
      "file",
      new File(
        [
          zipSync({
            "chat.csv": strToU8("stream,actor,seconds,text\nlaunch,ben,5,from the sheet\n"),
          }),
        ],
        "chat.zip",
        { type: "application/zip" },
      ),
    );
    const uploaded = await t.app.request(`/admin/drafts/${draftId}/sheets`, {
      method: "POST",
      headers: { cookie: t.cookieOf(admin) },
      body: form,
    });
    expect(uploaded.status).toBe(200);
    expect((await chat(post("Launch day"))).lines.map(({ text }) => text)).toEqual([
      "from the sheet",
    ]);
    const undone = await admin(
      "POST",
      `/admin/drafts/${draftId}/changes/${await latestChange(admin, draftId)}/undo`,
    );
    expect(undone.status, await undone.clone().text()).toBe(200);
    expect((await chat(post("Launch day"))).lines.map(({ text }) => text)).toEqual([
      "hello chat",
      "welcome in",
    ]);
  });

  it("won't stop being a stream while it has chat lines", async () => {
    const { draftId, admin, post, chat } = await drafted();
    const streamId = post("Launch day");
    const unmarked = await admin("PATCH", `/admin/drafts/${draftId}/items/${streamId}`, {
      changes: { stream: null },
    });
    expect(unmarked.status).toBe(400);
    expect(await unmarked.json()).toEqual({
      error: "This stream's chat has 2 lines. Delete them first, or delete the post.",
    });
    // With its lines gone, it can.
    for (const { id } of (await chat(streamId)).lines) {
      await admin("DELETE", `/admin/drafts/${draftId}/items/${id}`);
    }
    const again = await admin("PATCH", `/admin/drafts/${draftId}/items/${streamId}`, {
      changes: { stream: null },
    });
    expect(again.status).toBe(200);
  });
});
