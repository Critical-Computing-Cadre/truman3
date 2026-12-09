import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SearchResponse } from "@truman3/core";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const storage = createStorage(storageConfigFromEnv());
const dirs: string[] = [];

const POSTS = `id,body,actor,time,condition
bake,Bake sale Friday,ann,-5:00,
b_only,Bake in b only,ann,-5:00,b
later,Bake much later,ann,50:00,
other,The moon is cheese,ann,-5:00,
scrap,Scrap metal for sale,ann,-5:00,
`;

async function study({
  features = "{ search: true, spaces: true }",
  reactions = "",
}: {
  features?: string;
  reactions?: string;
} = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-search-"));
  dirs.push(dir);
  const slug = `search-${randomUUID().slice(0, 8)}`;
  const files: Record<string, string> = {
    "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Search
site: { name: Demo }
length: { days: 5 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: uniform }
  arms: [{ key: a }, { key: b }]
platform: { style: text, template: shortPosts, features: ${features} }
feed: { ranker: chronological }
flow: [{ step: feed }, { step: exit }]
`,
    "actors.csv": `username,name,bio,moderator,condition
ann,Ann Baker,Writes about cooking,,
sam,Sam the Mod,,yes,
cara,Cara,Loves a good scone,,
dan,Dan Bakeman,,,b
`,
    "spaces.csv": "key,name,description\nbaking,Baking Club,Bread and cakes\nchess,Chess,Moves\n",
    "posts.csv": POSTS,
    "removals.csv": "on,target,actor,time,reason,condition\npost,scrap,sam,-1:00,Rule 2,\n",
    ...(reactions ? { "reactions.csv": reactions } : {}),
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
  }
  const imported = await importStudyFolder(database.db, storage, dir, { launch: true });
  if (imported.status === "failed") {
    throw new Error(imported.issues.map((issue) => issue.message).join("\n"));
  }
  return { slug, versionId: imported.studyVersionId };
}

const meta = () => ({ clientEventId: randomUUID(), occurredAt: new Date().toISOString() });
const call = (cookie: string, method: string, url: string, body?: object) =>
  app.request(url, {
    method,
    headers: { "content-type": "application/json", cookie },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
async function join(slug: string) {
  const response = await app.request(`/studies/${slug}/enter`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ externalId: randomUUID() }),
  });
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

const withId = async (versionId: string, ref: string) => {
  const rows = await database.db
    .select()
    .from(schema.content)
    .where(eq(schema.content.studyVersionId, versionId));
  return rows.find(({ sourceRef }) => sourceRef === ref)?.id as string;
};
const search = async (cookie: string, query: string) => {
  const response = await call(cookie, "GET", `/search${query}`);
  return { status: response.status, body: (await response.json()) as SearchResponse };
};
const searchEvents = async (versionId: string) =>
  database.db
    .select()
    .from(schema.events)
    .where(eq(schema.events.type, "search.submitted"))
    .orderBy(asc(schema.events.id))
    .then((rows) => rows.filter((row) => row.studyVersionId === versionId));

async function write(cookie: string, body: string) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ ...meta(), body })) {
    form.set(key, value);
  }
  const made = await app.request("/posts", { method: "POST", headers: { cookie }, body: form });
  return ((await made.json()) as { id: string }).id;
}

const assignedTo = async (versionId: string) => {
  const [assigned] = await database.db
    .select({ key: schema.conditions.key })
    .from(schema.assignments)
    .innerJoin(schema.conditions, eq(schema.conditions.id, schema.assignments.conditionId))
    .where(eq(schema.assignments.studyVersionId, versionId));
  return assigned?.key;
};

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
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  storage.close();
  await database.destroy();
});

describe("search", () => {
  it("finds a visible post by its words", async () => {
    const { slug, versionId } = await study();
    const { status, body } = await search(await join(slug), "?q=bake");
    expect(status).toBe(200);
    expect(body.posts.map(({ id }) => id)).toContain(await withId(versionId, "bake"));
    expect(body.posts.some(({ body: text }) => text === "Bake sale Friday")).toBe(true);
  });

  it("never shows what the feed wouldn't", async () => {
    const { slug, versionId } = await study();
    const cookie = await join(slug);
    const ids = (await search(cookie, "?q=bake&tab=posts")).body.posts.map(({ id }) => id);
    expect(ids).not.toContain(await withId(versionId, "later"));
    expect(ids.includes(await withId(versionId, "b_only"))).toBe(
      (await assignedTo(versionId)) === "b",
    );
    expect(ids).not.toContain(await withId(versionId, "other"));
  });

  it("finds a removed post only for its author", async () => {
    const { slug } = await study({
      reactions: "on,nth,type,actor,after,body\npost,0,remove,sam,0:00,Rule 3\n",
    });
    const author = await join(slug);
    const id = await write(author, "bake my cake");
    const other = await join(slug);
    const mine = (await search(author, "?q=cake&tab=posts")).body.posts;
    expect(mine.map((post) => post.id)).toEqual([id]);
    expect(mine[0]?.removed).toBeDefined();
    expect((await search(other, "?q=cake&tab=posts")).body.posts).toEqual([]);
  });

  it("leaves out a post a moderator removed, which the feed shows only as a placeholder", async () => {
    const { slug, versionId } = await study();
    const cookie = await join(slug);
    const id = await withId(versionId, "scrap");
    const feed = (await (await call(cookie, "GET", "/feed")).json()) as {
      posts: { id: string; removed?: object }[];
    };
    expect(feed.posts.find((post) => post.id === id)?.removed).toBeDefined();
    expect((await search(cookie, "?q=scrap&tab=posts")).body.posts).toEqual([]);
  });

  it("finds people by name, username and bio, within their condition", async () => {
    const { slug, versionId } = await study();
    const cookie = await join(slug);
    const names = async (q: string) =>
      (await search(cookie, `?q=${q}&tab=people`)).body.people.map(({ username }) => username);
    expect(await names("ann")).toEqual(["ann"]);
    expect(await names("cara")).toEqual(["cara"]);
    expect(await names("scone")).toEqual(["cara"]);
    expect(await names("cooking")).toEqual(["ann"]);
    const inB = (await assignedTo(versionId)) === "b";
    expect((await names("bakeman")).includes("dan")).toBe(inB);
    const found = (await search(cookie, "?q=ann&tab=people")).body.people[0];
    expect(found).toMatchObject({ name: "Ann Baker", bio: "Writes about cooking" });
  });

  it("doesn't list the participant", async () => {
    const { slug } = await study();
    const cookie = await join(slug);
    const [me] = await database.db
      .select({ username: schema.actors.username })
      .from(schema.actors)
      .where(eq(schema.actors.driver, "human"))
      .orderBy(asc(schema.actors.id))
      .limit(1);
    expect(me).toBeDefined();
    expect(
      (await search(cookie, `?q=${me?.username}&tab=people`)).body.people.map((p) => p.username),
    ).not.toContain(me?.username);
  });

  it("finds communities only when spaces are on", async () => {
    const on = await study();
    const found = await search(await join(on.slug), "?q=baking&tab=spaces");
    expect(found.body.spaces).toEqual([
      { key: "baking", name: "Baking Club", description: "Bread and cakes" },
    ]);
    expect((await search(await join(on.slug), "?q=bread")).body.spaces).toHaveLength(1);
    const off = await study({ features: "{ search: true, spaces: false }" });
    expect((await search(await join(off.slug), "?q=baking")).body.spaces).toEqual([]);
  });

  it("rejects an empty or long query, and records nothing", async () => {
    const { slug, versionId } = await study();
    const cookie = await join(slug);
    expect((await search(cookie, "?q=")).status).toBe(400);
    expect((await search(cookie, `?q=${"a".repeat(101)}`)).status).toBe(400);
    expect(await searchEvents(versionId)).toEqual([]);
  });

  it("is off when the feature is off", async () => {
    const { slug } = await study({ features: "{ search: false }" });
    const cookie = await join(slug);
    const response = await call(cookie, "GET", "/search?q=bake");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "This isn't part of this platform." });
    expect((await call(cookie, "GET", "/search/recent")).status).toBe(403);
  });

  it("records a submission once, however often it is asked for", async () => {
    const { slug, versionId } = await study();
    const cookie = await join(slug);
    const id = randomUUID();
    await search(cookie, `?q=bake&s=${id}`);
    await search(cookie, `?q=bake&s=${id}`);
    expect(await searchEvents(versionId)).toHaveLength(1);
    await search(cookie, `?q=bake&s=${randomUUID()}`);
    expect(await searchEvents(versionId)).toHaveLength(2);
  });

  it("records each search with the totals found", async () => {
    const { slug, versionId } = await study();
    await search(await join(slug), "?q=bake");
    const events = await searchEvents(versionId);
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({
      query: "bake",
      tab: "top",
      posts: 1 + ((await assignedTo(versionId)) === "b" ? 1 : 0),
      people: (await assignedTo(versionId)) === "b" ? 2 : 1,
      spaces: 0,
    });
  });

  it("lists recent searches newest first, without repeats", async () => {
    const { slug } = await study();
    const cookie = await join(slug);
    for (const q of ["one", "two", "one", "three", "four", "five", "six"]) {
      await search(cookie, `?q=${q}`);
    }
    const recent = (await (await call(cookie, "GET", "/search/recent")).json()) as {
      queries: string[];
    };
    expect(recent.queries).toEqual(["six", "five", "four", "three", "one"]);
  });

  it("records the posts shown with surface search", async () => {
    const { slug, versionId } = await study();
    await search(await join(slug), "?q=moon");
    const impressions = await database.db
      .select()
      .from(schema.feedImpressions)
      .where(eq(schema.feedImpressions.surface, "search"));
    const id = await withId(versionId, "other");
    expect(
      impressions.some(({ items }) =>
        (items as { contentId: string }[]).some(({ contentId }) => contentId === id),
      ),
    ).toBe(true);
  });
});
