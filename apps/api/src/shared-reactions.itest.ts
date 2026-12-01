import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { exportStudy } from "@truman3/study-export";
import { importStudyFolder, withdrawParticipant } from "@truman3/study-import";
import { parse } from "csv-parse/sync";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

/**
 * Everyone's reactions count in a shared world (ADR 119): what one member does to a post or
 * comment moves what the others see.
 */

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const storage = createStorage(storageConfigFromEnv());
const dirs: string[] = [];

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

const meta = () => ({ clientEventId: randomUUID(), occurredAt: new Date().toISOString() });

interface StudyOptions {
  /** Leave out for a world per person. */
  worlds?: string;
  feed?: string;
  features?: string;
  template?: string;
  /** More platform settings, each starting with a newline and two spaces. */
  platform?: string;
  extra?: Record<string, string>;
}

/** A Forum study with two posts and, on the first, two comments, each pair scored alike. */
async function study({
  worlds = "worlds: { size: 2, waitMinutes: 10 }",
  feed = "",
  features = "",
  platform = "",
  template = "forum",
  extra = {},
}: StudyOptions = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-reactions-"));
  dirs.push(dir);
  const slug = `reactions-${randomUUID().slice(0, 8)}`;
  const files: Record<string, string> = {
    "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Reactions
site: { name: Commons }
length: { days: 1 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: uniform }
  arms: [{ key: a }]
${worlds}
platform:
  style: text
  template: ${template}
  features: { votes: true, likes: true, spaces: false${features} }${platform}
feed: { ranker: top${feed.includes("commentOrder") ? "" : ", commentOrder: top"}${feed} }
flow: [{ step: feed }, { step: exit }]
`,
    "actors.csv": "username,name\nbob,Bob\n",
    "posts.csv":
      "id,title,body,actor,likes,ups,downs,time\np1,First,first post,bob,3,5,0,-2:00\np2,Second,second post,bob,3,5,0,-1:00\n",
    "comments.csv":
      "id,body,actor,postID,ups,downs,time\nc1,first comment,bob,p1,2,0,-0:50\nc2,second comment,bob,p1,2,0,-0:40\n",
    ...extra,
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
  }
  const imported = await importStudyFolder(database.db, storage, dir, { launch: true });
  if (imported.status === "failed") {
    throw new Error(imported.issues.map((issue) => issue.message).join("\n"));
  }
  return slug;
}

interface Votable {
  id: string;
  body: string;
  ups: number;
  downs: number;
  likes: number;
  vote: string | null;
}
interface Author {
  username: string;
  karma?: number;
}
type Post = Votable & {
  author: Author;
  folded?: true;
  repostedBy?: { isViewer: boolean };
  poll?: { voted: number | null; options: { text: string; votes?: number }[] };
  comments: (Votable & { author: Author; folded?: true; removed?: object })[];
};

async function join(slug: string) {
  const externalId = randomUUID();
  const response = await app.request(`/studies/${slug}/enter`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ externalId }),
  });
  const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const call = (method: string, url: string, body?: object) =>
    app.request(url, {
      method,
      headers: { "content-type": "application/json", cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const json = async <T>(method: string, url: string, body?: object) =>
    (await (await call(method, url, body)).json()) as T;
  const feed = async (query = "") => (await json<{ posts: Post[] }>("GET", `/feed${query}`)).posts;
  const byBody = async (body: string) => {
    const found = (await feed()).find((post) => post.body === body);
    if (!found) throw new Error(`No post "${body}"`);
    return found;
  };
  /** A post's own page, where its comments are. */
  const page = async (postId: string) => {
    const [found] = await feed(`?surface=post&post=${postId}`);
    if (!found) throw new Error(`No page for ${postId}`);
    return found;
  };
  const ok = async (method: string, url: string, body: object) => {
    const response = await call(method, url, { ...meta(), ...body });
    expect(response.status, `${method} ${url}`).toBe(200);
    return response;
  };
  return {
    externalId,
    json,
    feed,
    byBody,
    page,
    vote: (id: string, value: "up" | "down" | null) => ok("POST", `/content/${id}/vote`, { value }),
    like: (id: string, active: boolean) => ok("POST", `/content/${id}/like`, { active }),
    choose: (id: string, option: number) => ok("POST", `/content/${id}/poll`, { option }),
    commentOn: async (id: string, body: string) =>
      ((await (await ok("POST", `/content/${id}/comments`, { body })).json()) as { id: string }).id,
    unfold: (id: string) => call("POST", `/content/${id}/unfold`, meta()),
    profile: (username: string) =>
      json<{ karma?: number; posts: Post[] }>("GET", `/actors/${username}`),
    username: async () => (await json<{ username: string }>("GET", "/me")).username,
    karma: async () => (await json<{ karma?: number }>("GET", "/me")).karma,
    write: async (title: string, body: string) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ ...meta(), title, body })) {
        form.set(key, value);
      }
      const made = await app.request("/posts", { method: "POST", headers: { cookie }, body: form });
      expect(made.status).toBe(200);
      return ((await made.json()) as { id: string }).id;
    },
  };
}

/** Two people in one world. */
async function pair(options: StudyOptions = {}) {
  const slug = await study(options);
  const ann = await join(slug);
  const cal = await join(slug);
  return { slug, ann, cal };
}

const comment = (post: Post, body: string) => {
  const found = post.comments.find((item) => item.body === body);
  if (!found) throw new Error(`No comment "${body}"`);
  return found;
};

describe("everyone's votes and likes in a shared world", () => {
  it("one person's downvote moves a comment for the other", async () => {
    for (const order of ["top", "best"]) {
      const { ann, cal } = await pair({ feed: `, commentOrder: ${order}` });
      const p1 = await ann.byBody("first post");
      const c1 = comment(await ann.page(p1.id), "first comment");

      await cal.vote(c1.id, "down");

      const seen = await ann.page(p1.id);
      expect(comment(seen, "first comment").downs, order).toBe(1);
      expect(
        seen.comments.map(({ body }) => body),
        order,
      ).toEqual(["second comment", "first comment"]);
    }
  });

  it("one person's upvote moves a post up for the other under top", async () => {
    const { ann, cal } = await pair();
    const p2 = await cal.byBody("second post");

    await cal.vote(p2.id, "up");

    const seen = await ann.feed();
    expect(seen.find(({ id }) => id === p2.id)?.ups).toBe(6);
    expect(seen.map(({ body }) => body).slice(0, 2)).toEqual(["second post", "first post"]);
  });

  it("a vote taken back or switched changes the other's count at once", async () => {
    const { ann, cal } = await pair();
    const p1 = await cal.byBody("first post");

    await cal.vote(p1.id, "up");
    expect(await ann.byBody("first post")).toMatchObject({ ups: 6, downs: 0, vote: null });
    await cal.vote(p1.id, "down");
    expect(await ann.byBody("first post")).toMatchObject({ ups: 5, downs: 1 });
    await cal.vote(p1.id, null);
    expect(await ann.byBody("first post")).toMatchObject({ ups: 5, downs: 0 });
  });

  it("a like counts once for everyone, and an unlike takes it back", async () => {
    const { ann, cal } = await pair();
    const mine = await ann.write("Mine", "Ann's post");

    await cal.like(mine, true);
    expect((await ann.byBody("Ann's post")).likes).toBe(1);
    expect((await cal.byBody("Ann's post")).likes).toBe(1);

    await cal.like(mine, false);
    expect((await ann.byBody("Ann's post")).likes).toBe(0);
    expect((await cal.byBody("Ann's post")).likes).toBe(0);
  });

  it("a like on the cast's post counts for the other too", async () => {
    const { ann, cal } = await pair();
    const p1 = await cal.byBody("first post");

    await cal.like(p1.id, true);

    expect((await ann.byBody("first post")).likes).toBe(4);
    expect((await cal.byBody("first post")).likes).toBe(4);
  });

  it("a repost ranks by the votes on what it passes along", async () => {
    const { ann, cal } = await pair({ features: ", reposts: true" });
    const p1 = await ann.byBody("first post");
    await ann.json("POST", `/content/${p1.id}/repost`, { ...meta(), active: true });

    await cal.vote(p1.id, "up");

    const seen = await ann.feed();
    const repost = seen.findIndex((post) => post.repostedBy?.isViewer);
    expect(seen[repost]?.ups).toBe(6);
    // It ranks above the post Cal didn't vote on.
    expect(repost).toBeLessThan(seen.findIndex(({ body }) => body === "second post"));
  });

  it("with reactions: own, nobody else's reactions show", async () => {
    const { ann, cal } = await pair({ feed: ", reactions: own" });
    const p1 = await ann.byBody("first post");
    const c1 = comment(await ann.page(p1.id), "first comment");

    await cal.vote(c1.id, "down");
    await cal.vote(p1.id, "up");
    await cal.like(p1.id, true);

    expect(comment(await ann.page(p1.id), "first comment").downs).toBe(0);
    expect(await ann.byBody("first post")).toMatchObject({ ups: 5, likes: 3 });
    // Their own still shows for them.
    expect(await cal.byBody("first post")).toMatchObject({ ups: 6, likes: 4 });
  });

  it("someone who withdraws takes their votes with them", async () => {
    const { slug, ann, cal } = await pair();
    const p1 = await ann.byBody("first post");
    await cal.vote(p1.id, "down");
    expect((await ann.byBody("first post")).downs).toBe(1);

    const result = await withdrawParticipant(database.db, storage, {
      slug,
      externalId: cal.externalId,
      reason: "asked to",
      requestedBy: "test",
    });
    expect(result.status).toBe("withdrawn");

    expect((await ann.byBody("first post")).downs).toBe(0);
  });

  it("a world of one behaves as before", async () => {
    const slug = await study({ worlds: "" });
    const ann = await join(slug);
    const p1 = await ann.byBody("first post");

    await ann.vote(p1.id, "up");
    await ann.like(p1.id, true);

    expect(await ann.byBody("first post")).toMatchObject({ ups: 6, likes: 4, vote: "up" });
  });
});

describe("everyone's poll choices and karma in a shared world", () => {
  const POLL = {
    "posts.csv":
      "id,title,body,actor,poll,pollResultsFirst,time\np1,First,first post,bob,Yes=4|No=2,,-2:00\n",
    "comments.csv": "id,body,actor,postID,time\n",
  };

  it("poll counts include the other's choice", async () => {
    const { ann, cal } = await pair({ extra: POLL });
    const p1 = await ann.byBody("first post");

    await cal.choose(p1.id, 1);
    await ann.choose(p1.id, 0);

    expect((await ann.byBody("first post")).poll).toEqual({
      voted: 0,
      options: [
        { text: "Yes", votes: 5 },
        { text: "No", votes: 3 },
      ],
    });
  });

  it("karma counts others' votes on what you wrote, and not your own", async () => {
    const { ann, cal } = await pair({ platform: "\n  startingKarma: 10" });
    const p1 = await ann.byBody("first post");
    const mine = await ann.commentOn(p1.id, "Ann's comment");

    await cal.vote(mine, "up");
    await ann.vote(mine, "up");

    expect(await ann.karma()).toBe(11);
    expect(comment(await cal.page(p1.id), "Ann's comment").author.karma).toBe(11);
    expect(comment(await ann.page(p1.id), "Ann's comment").author.karma).toBe(11);
  });

  it("with reactions: own, poll counts and karma are as before", async () => {
    const { ann, cal } = await pair({
      feed: ", reactions: own",
      platform: "\n  startingKarma: 10",
      extra: POLL,
    });
    const p1 = await ann.byBody("first post");
    const mine = await ann.commentOn(p1.id, "Ann's comment");

    await cal.choose(p1.id, 1);
    await ann.choose(p1.id, 0);
    await cal.vote(mine, "up");

    expect((await ann.byBody("first post")).poll?.options.map(({ votes }) => votes)).toEqual([
      5, 2,
    ]);
    expect(await ann.karma()).toBe(10);
  });
});

describe("folding comments below a score", () => {
  /** The first post starts low, so it would fold if posts did. */
  const LOW_POST =
    "id,title,body,actor,ups,downs,time\np1,First,first post,bob,1,0,-2:00\np2,Second,second post,bob,5,0,-1:00\n";

  /** The rows of an export's impressions.csv. */
  async function impressionsOf(slug: string) {
    const folder = mkdtempSync(path.join(tmpdir(), "truman-reactions-export-"));
    dirs.push(folder);
    await exportStudy(database.db, slug, folder);
    return parse(readFileSync(path.join(folder, "impressions.csv"), "utf8"), {
      columns: true,
    }) as Record<string, string>[];
  }

  it("a comment below foldBelow folds for everyone, and the record says so", async () => {
    const { slug, ann, cal } = await pair({
      feed: ", foldBelow: 2",
      extra: { "posts.csv": LOW_POST },
    });
    const p1 = await ann.byBody("first post");
    const c1 = comment(await ann.page(p1.id), "first comment");

    await cal.vote(c1.id, "down");

    for (const person of [ann, cal]) {
      const seen = await person.page(p1.id);
      expect(comment(seen, "first comment").folded).toBe(true);
      expect(comment(seen, "second comment").folded).toBeUndefined();
      // Posts never fold, however low.
      expect(seen.folded).toBeUndefined();
    }

    const rows = await impressionsOf(slug);
    const folded = rows.filter((row) => row.folded_comment_ids === c1.id);
    expect(folded.length).toBeGreaterThanOrEqual(2);
    expect(folded.every((row) => row.reactions === "everyone")).toBe(true);
    expect(rows.filter((row) => row.content_id === p1.id).at(0)?.folded_comment_ids).toBe("");
  });

  it("a removed comment isn't also folded", async () => {
    // Nobody can vote on what's removed, so it starts below the line.
    const { ann } = await pair({
      feed: ", foldBelow: 2",
      extra: {
        "actors.csv": "username,name,moderator\nbob,Bob,\nsam,Sam,yes\n",
        "comments.csv":
          "id,body,actor,postID,ups,downs,time\nc1,first comment,bob,p1,2,0,-0:50\nc2,second comment,bob,p1,0,5,-0:40\n",
        "removals.csv": "on,target,actor,time,reason,condition\ncomment,c2,sam,-0:30,,\n",
      },
    });
    const p1 = await ann.byBody("first post");

    const removed = (await ann.page(p1.id)).comments.filter((item) => item.removed);
    expect(removed).toHaveLength(1);
    expect(removed[0]?.folded).toBeUndefined();
  });

  it("showing a folded comment is recorded", async () => {
    const { ann, cal } = await pair({ feed: ", foldBelow: 2" });
    const p1 = await ann.byBody("first post");
    const c1 = comment(await ann.page(p1.id), "first comment");
    await cal.vote(c1.id, "down");

    expect((await ann.unfold(c1.id)).status).toBe(200);

    const events = await database.db
      .select({ type: schema.events.type, payload: schema.events.payload })
      .from(schema.events)
      .where(
        and(eq(schema.events.type, "content.unfolded"), eq(schema.events.targetContentId, c1.id)),
      );
    expect(events).toEqual([{ type: "content.unfolded", payload: {} }]);
  });

  it("records each person's own setting, and nothing in a world of one", async () => {
    const own = await pair({ feed: ", reactions: own" });
    await own.ann.feed();
    expect((await impressionsOf(own.slug)).every((row) => row.reactions === "own")).toBe(true);

    const slug = await study({ worlds: "" });
    await (await join(slug)).feed();
    expect((await impressionsOf(slug)).every((row) => row.reactions === "")).toBe(true);
  });
});

describe("a profile page", () => {
  it("counts reactions by the study's setting, as the feed does", async () => {
    const own = await pair({ feed: ", reactions: own" });
    const ownPost = await own.ann.byBody("first post");
    await own.cal.vote(ownPost.id, "up");
    const ownProfile = await own.ann.profile("bob");
    expect(ownProfile.posts.find(({ id }) => id === ownPost.id)?.ups).toBe(5);

    const everyone = await pair();
    const post = await everyone.ann.byBody("first post");
    await everyone.cal.vote(post.id, "up");
    const profile = await everyone.ann.profile("bob");
    expect(profile.posts.find(({ id }) => id === post.id)?.ups).toBe(6);
  });

  it("shows another member's karma as their comments do", async () => {
    const { ann, cal } = await pair({ platform: "\n  startingKarma: 10" });
    const p1 = await ann.byBody("first post");
    const mine = await ann.commentOn(p1.id, "Ann's comment");
    await cal.vote(mine, "up");

    expect((await cal.profile(await ann.username())).karma).toBe(11);
  });
});

describe("folding outside Forum", () => {
  it("marks nothing folded where the layout doesn't fold", async () => {
    const slug = await study({ worlds: "", template: "classic", feed: ", foldBelow: 5" });
    const ann = await join(slug);

    const p1 = await ann.byBody("first post");
    expect(p1.comments.length).toBeGreaterThan(0);
    expect(p1.comments.every(({ folded }) => folded === undefined)).toBe(true);
  });
});
