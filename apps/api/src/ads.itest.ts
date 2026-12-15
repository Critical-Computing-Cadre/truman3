import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FeedPost, FeedResponse } from "@truman3/core";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder, launchVersion } from "@truman3/study-import";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

// "Why am I seeing this ad?" (ADR 132): the text on a post and a pre-roll, the page, and the event.

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const storage = createStorage(storageConfigFromEnv());
const dirs: string[] = [];
const VIDEOS = path.resolve(import.meta.dirname, "../../../packages/core/src/video-fixtures");

/**
 * Three conditions. `a` has ads on and both pre-rolls. `b` has the `ads` feature off and no
 * pre-rolls, so it has no ads at all. `c` has ads on and one pre-roll, and hides the `ad-why` page.
 */
async function study() {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-ads-"));
  dirs.push(dir);
  const slug = `ads-${randomUUID().slice(0, 8)}`;
  const files: Record<string, string> = {
    "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Ads
site: { name: Demo }
sitePages: true
length: { days: 2 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: blocked, blockSize: 3 }
  arms:
    - key: a
    - key: b
      platform: { features: { ads: false }, prerollEvery: 0 }
    - key: c
platform:
  style: mixed
  template: videoPlatform
  prerolls:
    every: 2
    skipAfter: 5
    ads:
      - { id: coffee, video: ad.mp4, advertiser: Hollowbean Coffee, why: "Hollowbean paid {site} for this." }
      - { id: phone, video: ad.mp4, advertiser: Zephyr Talk, conditions: [a] }
media: { baseUrl: "https://cdn.example.com/m" }
flow: [{ step: feed }, { step: exit }]
`,
    "site-pages/ad-why.c.md": "---\nhide: true\n---\n",
    "actors.csv": "username,name\nann,Ann\n",
    "posts.csv": [
      "id,body,actor,ad,adWhy,condition,time",
      "own,Own why,ann,Sponsored,Zephyr paid {site} for this.,,-5:00",
      "plain,No why,ann,Promoted,,,-4:00",
      "onlya,Only in a,ann,Sponsored,,a,-3:00",
      "organic,Not an ad,ann,,,,-2:00",
      "",
    ].join("\n"),
  };
  mkdirSync(path.join(dir, "media/posts"), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  copyFileSync(path.join(VIDEOS, "h264.mp4"), path.join(dir, "media/posts/ad.mp4"));
  const imported = await importStudyFolder(database.db, storage, dir, { launch: true });
  if (imported.status === "failed") {
    throw new Error(imported.issues.map((issue) => issue.message).join("\n"));
  }
  return slug;
}

const call = (cookie: string, method: string, url: string, body?: object) =>
  app.request(url, {
    method,
    headers: { "content-type": "application/json", cookie },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

type Flow = {
  features: Record<string, boolean>;
  prerolls: { ads: { id: string; why: string | null }[] } | null;
  site: { pages: { key: string }[] | null; hiddenPages: string[] | null; adLabels: boolean };
};
const flowOf = async (cookie: string) =>
  (await (await call(cookie, "GET", "/me/flow")).json()) as Flow;
const feedOf = async (cookie: string) =>
  ((await (await call(cookie, "GET", "/feed")).json()) as FeedResponse).posts;
const byBody = (posts: FeedPost[], body: string) => posts.find((post) => post.body === body);

/** Enrolls people until there's one in each condition, since assignment is blocked. */
async function oneInEach(slug: string) {
  const people: Record<string, string> = {};
  for (let i = 0; i < 6 && Object.keys(people).length < 3; i += 1) {
    const response = await app.request(`/studies/${slug}/enter`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ externalId: randomUUID() }),
    });
    const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const flow = await flowOf(cookie);
    const key = !flow.features.ads
      ? "b"
      : flow.prerolls?.ads.some(({ id }) => id === "phone")
        ? "a"
        : "c";
    people[key] = cookie;
  }
  return people as { a: string; b: string; c: string };
}

type Version = typeof schema.studyVersions.$inferSelect;

/**
 * Launches a copy of the study's version with `change` made to it, as a version saved before this
 * step would be. A saved version can't change, so this is a new one, with the same conditions,
 * assignment counter and cast, saved directly.
 */
async function launchCopy(slug: string, change: (version: Version) => Partial<Version>) {
  const db = database.db;
  const [found] = await db.select().from(schema.studies).where(eq(schema.studies.slug, slug));
  const [version] = await db
    .select()
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.id, found?.liveVersionId as string));
  if (!found || !version) throw new Error("No live version.");
  const { id: _id, frozenAt: _frozenAt, ...rest } = version;
  const [copy] = await db
    .insert(schema.studyVersions)
    .values({
      ...rest,
      ...change(version),
      version: version.version + 1,
      contentHash: `${rest.contentHash}-old`,
    })
    .returning();
  const copyId = copy?.id as string;
  const conditions = await db
    .select()
    .from(schema.conditions)
    .where(eq(schema.conditions.studyVersionId, version.id));
  await db
    .insert(schema.conditions)
    .values(
      conditions.map(({ id: _, ...condition }) => ({ ...condition, studyVersionId: copyId })),
    );
  await db.insert(schema.assignmentCounters).values({ studyVersionId: copyId });
  const cast = await db
    .select()
    .from(schema.actors)
    .where(and(eq(schema.actors.studyVersionId, version.id), isNull(schema.actors.worldId)));
  await db
    .insert(schema.actors)
    .values(cast.map(({ id: _, ...actor }) => ({ ...actor, studyVersionId: copyId })));
  await db
    .update(schema.studyVersions)
    .set({ frozenAt: new Date() })
    .where(eq(schema.studyVersions.id, copyId));
  await launchVersion(db, found.id, copyId, "test");
}

const meta = () => ({ clientEventId: randomUUID(), occurredAt: new Date().toISOString() });
const report = async (cookie: string, event: object) =>
  (await (
    await call(cookie, "POST", "/events", {
      events: [{ ...meta(), type: "ad.why_opened", ...event }],
    })
  ).json()) as { recorded: number };

const opened = async () =>
  database.db.select().from(schema.events).where(eq(schema.events.type, "ad.why_opened"));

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

describe("why am I seeing this ad", () => {
  it("gives a post its own text, with the site's name in it, only where ads are on", async () => {
    const { a, b } = await oneInEach(await study());
    const posts = await feedOf(a);
    expect(byBody(posts, "Own why")).toMatchObject({
      ad: "Sponsored",
      adWhy: "Zephyr paid Demo for this.",
    });
    const plain = byBody(posts, "No why");
    expect(plain?.ad).toBe("Promoted");
    expect(plain?.adWhy).toBeUndefined();
    expect(byBody(posts, "Not an ad")?.adWhy).toBeUndefined();

    // With the ads feature off, the ads go and so does their text.
    const off = await feedOf(b);
    expect(off.some((post) => post.ad !== undefined || post.adWhy !== undefined)).toBe(false);
  });

  it("gives each pre-roll its text or null, and the page only where there are ads", async () => {
    const { a, b, c } = await oneInEach(await study());
    const flowA = await flowOf(a);
    expect(flowA.prerolls?.ads).toEqual([
      expect.objectContaining({ id: "coffee", why: "Hollowbean paid Demo for this." }),
      expect.objectContaining({ id: "phone", why: null }),
    ]);
    expect(flowA.site.pages?.map(({ key }) => key)).toContain("ad-why");
    expect(flowA.site.pages?.map(({ key }) => key)).toContain("ad-preferences");

    // No ads in b: the page isn't there, and it isn't called hidden either.
    const flowB = await flowOf(b);
    expect(flowB.prerolls).toBeNull();
    expect(flowB.site.pages?.map(({ key }) => key)).not.toContain("ad-why");
    expect(flowB.site.pages?.map(({ key }) => key)).not.toContain("ad-preferences");

    // c hides it by choice. A hidden written page is simply not in `pages`; `hiddenPages` is for
    // preview pages only.
    const flowC = await flowOf(c);
    expect(flowC.site.pages?.map(({ key }) => key)).not.toContain("ad-why");
    expect(flowC.site.pages?.map(({ key }) => key)).toContain("ad-preferences");
    expect((await call(c, "GET", "/site/ad-why")).status).toBe(404);
    expect((await call(a, "GET", "/site/ad-why")).status).toBe(200);
  });

  it("records an ad post's sheet opening with its content id, and the post's own ref", async () => {
    const { a } = await oneInEach(await study());
    const ad = byBody(await feedOf(a), "Own why") as FeedPost;
    // Whatever ref the browser sends, the post's own is what's recorded.
    expect(
      await report(a, { payload: { ad: "wrong", kind: "post" }, targetContentId: ad.id }),
    ).toEqual({
      recorded: 1,
    });
    const [event] = (await opened()).filter(({ targetContentId }) => targetContentId === ad.id);
    expect(event?.payload).toEqual({ ad: "own", kind: "post" });
  });

  it("refuses a post that isn't an ad, isn't theirs to see, or has no target", async () => {
    const { a, b } = await oneInEach(await study());
    const organic = byBody(await feedOf(a), "Not an ad") as FeedPost;
    const onlyA = byBody(await feedOf(a), "Only in a") as FeedPost;
    const before = (await opened()).length;
    for (const targetContentId of [organic.id, onlyA.id, randomUUID()]) {
      const event = { payload: { ad: "x", kind: "post" }, targetContentId };
      expect(await report(b, event)).toEqual({ recorded: 0 });
    }
    expect(
      await report(a, { payload: { ad: "organic", kind: "post" }, targetContentId: organic.id }),
    ).toEqual({ recorded: 0 });
    // A post with no target is skipped, as the other targeted events' are.
    const bad = await call(a, "POST", "/events", {
      events: [{ ...meta(), type: "ad.why_opened", payload: { ad: "own", kind: "post" } }],
    });
    expect(bad.status).toBe(200);
    expect(await bad.json()).toEqual({ recorded: 0 });
    expect((await opened()).length).toBe(before);
  });

  it("records a pre-roll's sheet opening only for one of the condition's ads", async () => {
    const { a, c } = await oneInEach(await study());
    expect(await report(a, { payload: { ad: "phone", kind: "preroll" } })).toEqual({ recorded: 1 });
    // c doesn't get `phone`, and nothing else is an ad.
    expect(await report(c, { payload: { ad: "phone", kind: "preroll" } })).toEqual({ recorded: 0 });
    expect(await report(c, { payload: { ad: "nothing", kind: "preroll" } })).toEqual({
      recorded: 0,
    });
    // c has `coffee`, but hides `ad-why`, so there's no control to open and nothing is recorded.
    expect(await report(c, { payload: { ad: "coffee", kind: "preroll" } })).toEqual({
      recorded: 0,
    });
    expect(await report(a, { payload: { ad: "coffee", kind: "preroll" } })).toEqual({
      recorded: 1,
    });
  });

  it("skips an ad post's sheet opening where the condition hides the page", async () => {
    const { c } = await oneInEach(await study());
    const ad = byBody(await feedOf(c), "Own why") as FeedPost;
    expect(ad.ad).toBe("Sponsored");
    expect(
      await report(c, { payload: { ad: "own", kind: "post" }, targetContentId: ad.id }),
    ).toEqual({ recorded: 0 });
  });

  it("draws Video's new ad labels only for a version saved with the ad-why page", async () => {
    const slug = await study();
    const { a, c } = await oneInEach(slug);
    // Even c, which hides the page, has the file for everyone, so the version is a new one.
    expect((await flowOf(a)).site.adLabels).toBe(true);
    expect((await flowOf(c)).site.adLabels).toBe(true);

    // A version saved before this step has no ad-why file at all.
    await launchCopy(slug, (version) => ({
      pages: Object.fromEntries(
        Object.entries(version.pages as Record<string, string>).filter(
          ([file]) => !file.startsWith("site-pages/ad-why."),
        ),
      ),
    }));
    const old = await flowOf((await oneInEach(slug)).a);
    expect(old.site.adLabels).toBe(false);
    expect(old.site.pages).not.toBeNull();
  });

  it("draws no new ad labels where the study has site pages off", async () => {
    const slug = await study();
    await launchCopy(slug, (version) => ({
      settings: { ...(version.settings as object), sitePages: false },
    }));
    const flow = await flowOf((await oneInEach(slug)).a);
    expect(flow.site.pages).toBeNull();
    expect(flow.site.adLabels).toBe(false);
  });
});
