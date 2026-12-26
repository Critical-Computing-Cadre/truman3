import { randomUUID } from "node:crypto";
import path from "node:path";
import { setUpTeam } from "@truman3/accounts";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

/** How much the API holds of everyone's uploads at once, for people who are signed in (ADR 136). */

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const storage = createStorage(storageConfigFromEnv());
const EATSNAP = path.resolve(import.meta.dirname, "../../../studies/examples/eatsnap");
const MB = 1024 * 1024;

beforeAll(async () => {
  database = await createTestDatabase();
  await storage.ensureBucket();
  app = createApp({
    pingDatabase: database.ping,
    db: database.db,
    storage,
    mediaPublicUrl: "http://media.test",
    getClientIp: () => undefined,
    secureCookies: false,
  });
});

afterAll(async () => {
  storage.close();
  await database.destroy();
});

const cookieOf = (response: Response) =>
  (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const json = (url: string, body: object) =>
  app.request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function researcher() {
  const id = randomUUID().slice(0, 8);
  const email = `${id}@example.edu`;
  const { teamId, password } = await setUpTeam(database.db, {
    teamName: id,
    slug: id,
    email,
    name: "Owner",
  });
  return { teamId, cookie: cookieOf(await json("/admin/login", { email, password })) };
}

/** Starts an upload that says it's this big, and sends nothing more until it's called off. */
function start(url: string, cookie: string, bytes: number) {
  const off = new AbortController();
  const answer = Promise.resolve(
    app.request(url, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "multipart/form-data; boundary=x",
        "content-length": String(bytes),
      },
      body: new ReadableStream<Uint8Array>({
        start: (controller) =>
          off.signal.addEventListener("abort", () => controller.error(new Error("gone"))),
      }),
      duplex: "half",
    } as RequestInit),
  );
  return {
    /** Its answer if it's refused straight away, or null if it's being read. */
    refused: () =>
      Promise.race([answer, new Promise<null>((resolve) => setTimeout(() => resolve(null), 300))]),
    stop: async () => {
      off.abort();
      await answer.catch(() => null);
    },
  };
}

describe("uploads at once", () => {
  it("has room for one large zip, and keeps pictures' and participants' room apart", async () => {
    const { teamId, cookie } = await researcher();
    const other = await researcher();
    const slug = `uploads-${randomUUID().slice(0, 8)}`;
    const imported = await importStudyFolder(database.db, storage, EATSNAP, {
      teamId,
      launch: true,
      change: (study) => ({ ...study, settings: { ...study.settings, slug } }),
    });
    expect(imported.status).toBe("imported");
    const join = async () =>
      cookieOf(await json(`/studies/${slug}/enter`, { externalId: randomUUID() }));
    const [ann, cal] = [await join(), await join()];

    const large = start("/admin/bundles", cookie, 200 * MB);
    expect(await large.refused()).toBeNull();
    const second = await start("/admin/bundles", other.cookie, 20 * MB).refused();
    expect(second?.status).toBe(503);
    expect(second?.headers.get("retry-after")).toBe("30");

    // Other labs go on adding pictures to their drafts.
    const picture = start(`/admin/drafts/${randomUUID()}/images`, other.cookie, 10 * MB);
    expect(await picture.refused()).toBeNull();

    // Participants go on posting. One of them can't take all of their room.
    const most = start("/posts", ann, 100 * MB);
    expect(await most.refused()).toBeNull();
    const more = await start("/posts", ann, 10 * MB).refused();
    expect(more?.status).toBe(503);
    expect(await more?.json()).toEqual({
      error: "The server is busy with other uploads. Please try again in a minute.",
    });
    const theirs = start("/posts", cal, 10 * MB);
    expect(await theirs.refused()).toBeNull();
    // With no room left for photos, words still get through.
    const last = start("/posts", cal, 9 * MB);
    expect(await last.refused()).toBeNull();
    expect((await start("/posts", cal, 5 * MB).refused())?.status).toBe(503);
    const words = new FormData();
    words.set("clientEventId", randomUUID());
    words.set("occurredAt", new Date().toISOString());
    words.set("body", "Only words");
    const posted = await app.request(
      new Request("http://api.test/posts", {
        method: "POST",
        headers: { cookie: cal },
        body: words,
      }),
    );
    // It got as far as the route. This study is one where every post has a photo.
    expect(await posted.json()).toEqual({ error: "Add a photo to your post." });

    await Promise.all([large, picture, most, theirs, last].map((each) => each.stop()));
    const after = start("/admin/bundles", other.cookie, 200 * MB);
    expect(await after.refused()).toBeNull();
    await after.stop();
  });
});
