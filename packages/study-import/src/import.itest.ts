import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEBRIEF_FILE,
  DEFAULT_DEBRIEF,
  defaultPreviewItems,
  defaultPreviewPage,
  defaultSettingsPage,
  defaultWrittenPage,
  previewPageFile,
  previewPagesFor,
  readPreviewPageFile,
  readSettingsPageFile,
  settingsPageFile,
  settingsPagesFor,
  sitePageFile,
  studySettingsSchema,
  writeSettingsPageFile,
  writtenPagesFor,
} from "@truman3/core";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { freezeSitePages, importStudyFolder } from "./import.ts";

const YAML = (slug: string, extra = "") => `
schemaVersion: 1
slug: ${slug}
title: Demo
site: { name: Demo }
length: { days: 2 }
entry: { idParam: PID, idLabel: Prolific ID, source: prolific }
conditions:
  assignment: { method: uniform }
  arms: [{ key: a, factors: { tone: warm } }, { key: b, weight: 2 }]
feed: { ranker: chronological }
likes:
  posts: [7, 8, 9]
  comments: [5]
flow: [{ step: consent, page: pages/consent.md }, { step: feed }]
${extra}
`;

const FILES = (slug: string) => ({
  "study.yaml": YAML(slug),
  "pages/consent.md": "# Consent",
  "actors.csv": "username,name,age,bio,picture\nann,Ann,30,Hi there,ann.jpg\nbob,Bob,,,\n",
  "posts.csv":
    "id,body,picture,actor,likes,time,condition\n" +
    "1,hello,one.jpg,ann,,0:00,a\n" +
    "2,fixed,,bob,3,-1:00,b\n",
  "comments.csv": "id,body,actor,postID,time\n1,nice,bob,1,0:05\n",
  "reactions.csv": "on,nth,type,actor,after,body,condition\npost,0,reply,ann,0:04,Cool,a\n",
  "media/actors/ann.jpg": "ann's picture",
  "media/posts/one.jpg": "post picture",
});

let database: Awaited<ReturnType<typeof createTestDatabase>>;
const storage = createStorage(storageConfigFromEnv());
const folders: string[] = [];
let counter = 0;

function folder(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-import-"));
  folders.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const uniqueSlug = () => {
  counter += 1;
  return `demo-${counter}`;
};

/** Imports and fails the test with the study's errors if that doesn't work. */
async function imported(dir: string) {
  const result = await importStudyFolder(database.db, storage, dir);
  if (result.status === "failed") {
    throw new Error(result.issues.map((issue) => issue.message).join("\n"));
  }
  return result;
}

beforeAll(async () => {
  database = await createTestDatabase();
});

afterEach(() => {
  for (const dir of folders.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

afterAll(async () => {
  storage.close();
  await database.destroy();
});

describe("importStudyFolder", () => {
  it("saves everything in the study and freezes the version", async () => {
    const { db } = database;
    const result = await imported(folder(FILES(uniqueSlug())));
    const versionId = result.studyVersionId;

    const [version] = await db
      .select()
      .from(schema.studyVersions)
      .where(eq(schema.studyVersions.id, versionId));
    expect(version?.frozenAt).toBeInstanceOf(Date);
    expect(version?.version).toBe(1);
    expect(version?.pages).toEqual({ "pages/consent.md": "# Consent" });

    const conditions = await db
      .select()
      .from(schema.conditions)
      .where(eq(schema.conditions.studyVersionId, versionId));
    expect(conditions.map(({ key, factors, weight }) => ({ key, factors, weight }))).toEqual(
      expect.arrayContaining([
        { key: "a", factors: { tone: "warm" }, weight: 1 },
        { key: "b", factors: {}, weight: 2 },
      ]),
    );

    const actors = await db
      .select()
      .from(schema.actors)
      .where(eq(schema.actors.studyVersionId, versionId));
    const ann = actors.find((actor) => actor.username === "ann");
    expect(ann?.driver).toBe("scripted");
    expect(ann?.profile).toMatchObject({ name: "Ann", age: 30, bio: "Hi there" });

    const content = await db
      .select()
      .from(schema.content)
      .where(eq(schema.content.studyVersionId, versionId));
    const post = content.find((item) => item.sourceRef === "1" && item.kind === "post");
    const comment = content.find((item) => item.kind === "comment");
    expect(post).toMatchObject({ offsetMs: 0, conditions: ["a"], authorActorId: ann?.id });
    expect(comment).toMatchObject({ parentId: post?.id, offsetMs: 300_000, baseLikes: 5 });

    const reactions = await db
      .select()
      .from(schema.scriptedReactions)
      .where(eq(schema.scriptedReactions.studyVersionId, versionId));
    expect(reactions).toMatchObject([
      { on: "post", nth: 0, type: "reply", afterMs: 240_000, body: "Cool", conditions: ["a"] },
    ]);
  });

  it("saves the study's own watched items, with who says them and the post one is on", async () => {
    const slug = uniqueSlug();
    const { studyVersionId } = await imported(
      folder({
        ...FILES(slug),
        "study.yaml": YAML(slug, "worlds: { made: on-request, scheduled: true }"),
        "watched.csv":
          "id,actor,body,title,on\nv01,bob,Something rude,,1\nv02,ann,A rude post,Rude,\n",
      }),
    );
    const rows = await database.db
      .select()
      .from(schema.watchedScripts)
      .where(eq(schema.watchedScripts.studyVersionId, studyVersionId))
      .orderBy(schema.watchedScripts.ref);
    const actors = await database.db
      .select({ id: schema.actors.id, username: schema.actors.username })
      .from(schema.actors)
      .where(eq(schema.actors.studyVersionId, studyVersionId));
    const idOf = (username: string) => actors.find((actor) => actor.username === username)?.id;
    const [post] = await database.db
      .select({ id: schema.content.id })
      .from(schema.content)
      .where(
        and(eq(schema.content.studyVersionId, studyVersionId), eq(schema.content.sourceRef, "1")),
      );
    expect(rows).toEqual([
      expect.objectContaining({
        ref: "v01",
        actorId: idOf("bob"),
        body: "Something rude",
        title: null,
        onContentId: post?.id,
      }),
      expect.objectContaining({
        ref: "v02",
        actorId: idOf("ann"),
        body: "A rude post",
        title: "Rude",
        onContentId: null,
      }),
    ]);
    // They're part of the frozen version.
    await expect(
      database.db
        .update(schema.watchedScripts)
        .set({ body: "changed" })
        .where(eq(schema.watchedScripts.studyVersionId, studyVersionId)),
    ).rejects.toThrow();
  });

  it("protects reactions in a frozen version, like the rest of its contents", async () => {
    const result = await imported(folder(FILES(uniqueSlug())));

    await expect(
      database.db
        .update(schema.scriptedReactions)
        .set({ body: "changed" })
        .where(eq(schema.scriptedReactions.studyVersionId, result.studyVersionId)),
    ).rejects.toThrow();
  });

  it("keeps a like count the study sets, and draws the rest from its list", async () => {
    const result = await imported(folder(FILES(uniqueSlug())));
    const content = await database.db
      .select()
      .from(schema.content)
      .where(eq(schema.content.studyVersionId, result.studyVersionId));

    expect(content.find((item) => item.sourceRef === "2")?.baseLikes).toBe(3);
    expect([7, 8, 9]).toContain(content.find((item) => item.sourceRef === "1")?.baseLikes);
  });

  it("gives content zero likes when the study doesn't ask for random ones", async () => {
    const files = FILES(uniqueSlug());
    const result = await imported(
      folder({
        ...files,
        "study.yaml": files["study.yaml"].replace(/likes:\n.*\n.*\n/, ""),
      }),
    );
    const content = await database.db
      .select()
      .from(schema.content)
      .where(
        and(
          eq(schema.content.studyVersionId, result.studyVersionId),
          eq(schema.content.sourceRef, "1"),
        ),
      );

    expect(content.map((item) => item.baseLikes)).toEqual([0, 0]);
  });

  it("does nothing when the same content is imported again", async () => {
    const dir = folder(FILES(uniqueSlug()));

    const first = await imported(dir);
    const second = await imported(dir);

    expect(first.status).toBe("imported");
    expect(second).toMatchObject({
      status: "unchanged",
      studyVersionId: first.studyVersionId,
      mediaUploaded: 0,
    });
  });

  it("creates a new version when content changes, leaving the old one alone", async () => {
    const slug = uniqueSlug();
    const first = await imported(folder(FILES(slug)));
    const second = await imported(
      folder({
        ...FILES(slug),
        "comments.csv": "id,body,actor,postID,time\n1,changed,bob,1,0:05\n",
      }),
    );

    expect(second.version).toBe(2);
    expect(second.studyVersionId).not.toBe(first.studyVersionId);

    const original = await database.db
      .select()
      .from(schema.content)
      .where(
        and(
          eq(schema.content.studyVersionId, first.studyVersionId),
          isNotNull(schema.content.parentId),
        ),
      );
    expect(original[0]?.body).toBe("nice");
  });

  it("makes media available at a URL, stored by its contents", async () => {
    const result = await imported(folder(FILES(uniqueSlug())));
    const [post] = await database.db
      .select()
      .from(schema.content)
      .where(
        and(
          eq(schema.content.studyVersionId, result.studyVersionId),
          eq(schema.content.sourceRef, "1"),
          eq(schema.content.kind, "post"),
        ),
      );

    expect(post?.attachments[0]?.key).toMatch(/^media\/[0-9a-f]{64}\.jpg$/);
    const response = await fetch(`${process.env.MEDIA_PUBLIC_URL}/${post?.attachments[0]?.key}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("post picture");
  });

  it("leaves hosted media where it is, and doesn't need local copies", async () => {
    const files = FILES(uniqueSlug());
    const { "media/actors/ann.jpg": _actor, "media/posts/one.jpg": _post, ...withoutMedia } = files;
    const result = await imported(
      folder({
        ...withoutMedia,
        "study.yaml": `${files["study.yaml"]}\nmedia: { baseUrl: "https://cdn.example.com/my-study" }\n`,
      }),
    );
    const [post] = await database.db
      .select()
      .from(schema.content)
      .where(
        and(
          eq(schema.content.studyVersionId, result.studyVersionId),
          eq(schema.content.sourceRef, "1"),
          eq(schema.content.kind, "post"),
        ),
      );

    expect(result.mediaUploaded).toBe(0);
    expect(post?.attachments[0]?.key).toBe("https://cdn.example.com/my-study/one.jpg");
  });

  it("refuses a study with errors and saves nothing", async () => {
    const slug = uniqueSlug();
    const result = await importStudyFolder(
      database.db,
      storage,
      folder({ ...FILES(slug), "posts.csv": "id,body,actor,time\n1,hi,nobody,0:00\n" }),
    );

    expect(result.status).toBe("failed");
    expect(
      await database.db.select().from(schema.studies).where(eq(schema.studies.slug, slug)),
    ).toEqual([]);
  });

  it("imports the eatsnap reference study", { timeout: 120_000 }, async () => {
    const eatsnap = path.resolve(import.meta.dirname, "../../../studies/examples/eatsnap");
    const first = await imported(eatsnap);
    const versionId = first.studyVersionId;
    const { db } = database;

    const content = await db
      .select()
      .from(schema.content)
      .where(eq(schema.content.studyVersionId, versionId));
    const posts = content.filter((item) => item.kind === "post");
    const comments = content.filter((item) => item.kind === "comment");
    const actors = await db
      .select()
      .from(schema.actors)
      .where(eq(schema.actors.studyVersionId, versionId));
    const reactions = await db
      .select()
      .from(schema.scriptedReactions)
      .where(eq(schema.scriptedReactions.studyVersionId, versionId));

    expect(posts).toHaveLength(284);
    expect(comments).toHaveLength(342);
    expect(actors).toHaveLength(76);
    expect(reactions).toHaveLength(174);
    expect(posts.every((post) => post.attachments[0]?.key?.startsWith("media/"))).toBe(true);
    expect(comments.filter((comment) => comment.conditions.length > 0)).toHaveLength(25);

    const firstLikes = new Map(
      content.map((item) => [`${item.kind}-${item.sourceRef}`, item.baseLikes]),
    );
    expect(new Set(posts.map((post) => post.baseLikes))).toEqual(new Set([1, 2, 3, 4, 5, 6]));

    // Re-importing into a fresh database draws the same like counts, since the seed comes from the content.
    const fresh = await createTestDatabase();
    try {
      const again = await importStudyFolder(fresh.db, storage, eatsnap);
      expect(again.status).toBe("imported");
      const contentAgain = await fresh.db.select().from(schema.content);
      const likesAgain = new Map(
        contentAgain.map((item) => [`${item.kind}-${item.sourceRef}`, item.baseLikes]),
      );
      expect(likesAgain).toEqual(firstLikes);
    } finally {
      await fresh.destroy();
    }
  });
});

/** A settings page file that's known to be readable. */
function readSettingsPage(file: string) {
  const read = readSettingsPageFile(file);
  if ("error" in read) throw new Error(read.error);
  return read.page;
}

const previewItemsOf = async (studyVersionId: string) => {
  const [version] = await database.db
    .select({ previewItems: schema.studyVersions.previewItems })
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.id, studyVersionId));
  return version?.previewItems as Record<string, unknown>[];
};

describe("written site pages", () => {
  const pagesOf = async (studyVersionId: string) => {
    const [version] = await database.db
      .select({ pages: schema.studyVersions.pages })
      .from(schema.studyVersions)
      .where(eq(schema.studyVersions.id, studyVersionId));
    return version?.pages as Record<string, string>;
  };
  // With site pages on, the study needs somewhere for the settings debrief: here, the exit message.
  const sitePagesYaml = (slug: string, extra = "") =>
    YAML(slug, `sitePages: true\n${extra}`).replace(
      "{ step: feed }]",
      "{ step: feed }, { step: exit }]",
    );
  const withSitePages = (slug: string, extra = "") => ({
    ...FILES(slug),
    "study.yaml": sitePagesYaml(slug, extra),
  });

  it("copies every default page into the version, with its title, beside the study's own", async () => {
    const slug = uniqueSlug();
    const result = await imported(
      folder({
        ...FILES(slug),
        "study.yaml": sitePagesYaml(slug).replace(
          "site: { name: Demo }",
          "site: { name: Demo, terms: pages/terms.md, privacy: pages/privacy.md }",
        ),
        "pages/terms.md": "Our own terms.",
        "pages/privacy.md": "Our own privacy page.",
        "site-pages/about.md": "We are Demo.",
        "site-pages/about.b.md": "---\ntitle: Who we are\n---\nWe are Demo, for b.",
      }),
    );
    const pages = await pagesOf(result.studyVersionId);

    const own = ["terms", "privacy"];
    for (const key of writtenPagesFor("classic").filter((key) => !own.includes(key))) {
      expect(pages).toHaveProperty([sitePageFile(key)]);
    }
    // The study's own page keeps its words, and gets the default title written in.
    expect(pages["site-pages/about.md"]).toBe("---\ntitle: About {site}\n---\nWe are Demo.");
    expect(pages["site-pages/about.b.md"]).toBe("---\ntitle: Who we are\n---\nWe are Demo, for b.");
    // A copied default carries its title, so the version never reads one from code.
    const help = defaultWrittenPage("classic", "help");
    expect(pages["site-pages/help.md"]).toBe(`---\ntitle: ${help.title}\n---\n${help.text}`);
    // The study's own terms and privacy pages stand for the written ones, so no default is copied.
    expect(pages).not.toHaveProperty(["site-pages/terms.md"]);
    expect(pages).not.toHaveProperty(["site-pages/privacy.md"]);
    expect(pages["pages/terms.md"]).toBe("Our own terms.");
    expect(pages["pages/privacy.md"]).toBe("Our own privacy page.");
  });

  it("saves an ad's why text, and copies the ad-why and ad-preferences pages", async () => {
    const result = await imported(
      folder({
        ...withSitePages(uniqueSlug()),
        "posts.csv":
          "id,body,actor,time,ad,adWhy\n1,Buy,ann,0:00,yes,Paid for by Zephyr.\n2,Other,bob,0:10,yes,\n",
      }),
    );
    const rows = await database.db
      .select({ body: schema.content.body, adWhy: schema.content.adWhy })
      .from(schema.content)
      .where(eq(schema.content.studyVersionId, result.studyVersionId));
    expect(rows.find((row) => row.body === "Buy")?.adWhy).toBe("Paid for by Zephyr.");
    expect(rows.find((row) => row.body === "Other")?.adWhy).toBeNull();

    const pages = await pagesOf(result.studyVersionId);
    expect(pages).toHaveProperty(["site-pages/ad-why.md"]);
    expect(pages).toHaveProperty(["site-pages/ad-preferences.yaml"]);
  });

  it("copies every settings page and the debrief into the version, beside the study's own", async () => {
    const own =
      "groups:\n  - settings:\n      - key: likes\n        label: Likes\n        switch: false\n";
    const result = await imported(
      folder({ ...withSitePages(uniqueSlug()), "site-pages/notifications.yaml": own }),
    );
    const pages = await pagesOf(result.studyVersionId);

    for (const key of settingsPagesFor("classic").filter((key) => key !== "notifications")) {
      expect(pages[settingsPageFile(key)]).toBe(
        writeSettingsPageFile(defaultSettingsPage("classic", key)),
      );
    }
    // The study's own page keeps its settings, and gets the default title written in, so the
    // version never reads one from code.
    const saved = readSettingsPageFile(pages["site-pages/notifications.yaml"] ?? "");
    const { title } = defaultSettingsPage("classic", "notifications");
    expect(saved).toEqual({ page: { ...readSettingsPage(own), title } });
    // The debrief's words are copied in too, so the version never reads them from code.
    expect(pages[DEBRIEF_FILE]).toBe(DEFAULT_DEBRIEF);
  });

  it("keeps a settings page's own title, and one for a condition gets the default", async () => {
    const titled =
      "title: Alerts\ngroups:\n  - settings:\n      - key: a\n        label: A\n        switch: true\n";
    const forB = "groups:\n  - settings:\n      - key: a\n        label: A\n        switch: true\n";
    const result = await imported(
      folder({
        ...withSitePages(uniqueSlug()),
        "site-pages/notifications.yaml": titled,
        "site-pages/notifications.b.yaml": forB,
      }),
    );
    const pages = await pagesOf(result.studyVersionId);

    expect(pages["site-pages/notifications.yaml"]).toBe(titled);
    const { title } = defaultSettingsPage("classic", "notifications");
    expect(readSettingsPageFile(pages["site-pages/notifications.b.yaml"] ?? "")).toEqual({
      page: { ...readSettingsPage(forB), title },
    });
  });

  it("keeps a study's own debrief", async () => {
    const result = await imported(
      folder({
        ...withSitePages(uniqueSlug()),
        "site-pages/debrief.md": "Those settings were for the study.",
        "site-pages/debrief.b.md": "Those settings on {site} were for the study.",
      }),
    );
    const pages = await pagesOf(result.studyVersionId);

    expect(pages[DEBRIEF_FILE]).toBe("Those settings were for the study.");
    expect(pages["site-pages/debrief.b.md"]).toBe("Those settings on {site} were for the study.");
  });

  it("titles a page that something the study added opens with that thing's label", async () => {
    const result = await imported(
      folder({
        ...withSitePages(
          uniqueSlug(),
          "platform: { style: mixed, decor: { add: [{ label: Rewards, page: rewards }] } }",
        ),
        "site-pages/rewards.md": "Points!",
      }),
    );

    expect((await pagesOf(result.studyVersionId))["site-pages/rewards.md"]).toBe(
      "---\ntitle: Rewards\n---\nPoints!",
    );
  });

  it("copies nothing when the decor feature is off everywhere", async () => {
    const result = await imported(
      folder(withSitePages(uniqueSlug(), "platform: { style: mixed, features: { decor: false } }")),
    );

    const pages = await pagesOf(result.studyVersionId);
    expect(Object.keys(pages).filter((file) => file.startsWith("site-pages/"))).toEqual([]);
  });

  it("a study without sitePages is saved as before", async () => {
    const before = studySettingsSchema.parse({
      schemaVersion: 1,
      slug: "x",
      title: "X",
      site: { name: "X" },
      length: { days: 1 },
      entry: { idParam: "PID", idLabel: "ID", source: "x" },
      conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }] },
      flow: [{ step: "feed" }],
    });
    const study = { settings: before, pages: { "pages/x.md": "x" } } as never;
    expect(freezeSitePages(study)).toBe(study);

    // The hash this fixture had before site pages existed, so importing it again finds it unchanged.
    // If FILES or YAML above change, re-pin it: run this test on main with the new fixture, and
    // copy the hash it reports. A change here alone means older studies would hash differently.
    const result = await imported(folder(FILES("before-site-pages")));
    expect(result.contentHash).toBe(
      "fea0c70a6a4fb6d9198f7f1790647959229ba4a4a93c025944ca2d5c0b3a2fe8",
    );
    const pages = await pagesOf(result.studyVersionId);
    expect(Object.keys(pages).filter((file) => file.startsWith("site-pages/"))).toEqual([]);
    expect(await previewItemsOf(result.studyVersionId)).toEqual([]);
  });

  it("saving the same study twice gives one version", async () => {
    const dir = folder(withSitePages(uniqueSlug()));

    const first = await imported(dir);
    const second = await imported(dir);

    expect(first.status).toBe("imported");
    expect(second).toMatchObject({ status: "unchanged", studyVersionId: first.studyVersionId });
  });

  describe("preview pages", () => {
    const ITEMS = "id,title,subtitle,badge,picture,emoji,detail,actor,condition\n";

    it("copies every preview page of the layout into the version, with {feature} filled", async () => {
      const result = await imported(folder(withSitePages(uniqueSlug())));
      const pages = await pagesOf(result.studyVersionId);

      for (const key of previewPagesFor("classic")) {
        const read = readPreviewPageFile(pages[previewPageFile(key)] ?? "");
        const { title } = defaultPreviewPage(key);
        expect(read).toEqual({
          page: {
            ...defaultPreviewPage(key),
            banner: `${title} is new, and we're still building it. Here's an early look.`,
          },
        });
      }
    });

    it("gives a page with no items of its own twelve default items, by the cast in turn", async () => {
      const result = await imported(folder(withSitePages(uniqueSlug())));
      const items = await previewItemsOf(result.studyVersionId);

      const marketplace = items.filter((item) => item.page === "marketplace");
      expect(marketplace).toHaveLength(12);
      expect(marketplace.map((item) => item.ref)).toEqual(
        Array.from({ length: 12 }, (_, index) => `default-${index + 1}`),
      );
      expect(marketplace.map((item) => item.actor)).toEqual(
        Array.from({ length: 12 }, (_, index) => (index % 2 === 0 ? "ann" : "bob")),
      );
      const [first] = defaultPreviewItems("marketplace");
      expect(marketplace[0]).toEqual({
        page: "marketplace",
        ref: "default-1",
        title: first?.title,
        subtitle: first?.subtitle,
        badge: first?.badge,
        picture: null,
        emoji: first?.emoji,
        detail: first?.detail,
        actor: "ann",
        conditions: [],
      });
      for (const key of previewPagesFor("classic")) {
        expect(items.filter((item) => item.page === key)).toHaveLength(12);
      }
    });

    it("a condition that sees items of the study's own gets no defaults; the others do", async () => {
      const result = await imported(
        folder({
          ...withSitePages(uniqueSlug()),
          "site-pages/marketplace.csv": `${ITEMS}m1,Blue bike,Lightly used,$40,bike.jpg,,Rides well.,bob,b\n`,
          "media/site-pages/bike.jpg": "a bike",
        }),
      );
      const items = await previewItemsOf(result.studyVersionId);

      const marketplace = items.filter((item) => item.page === "marketplace");
      expect(marketplace).toEqual([
        {
          page: "marketplace",
          ref: "m1",
          title: "Blue bike",
          subtitle: "Lightly used",
          badge: "$40",
          picture: expect.stringMatching(/^media\/[0-9a-f]{64}\.jpg$/),
          emoji: null,
          detail: "Rides well.",
          actor: "bob",
          conditions: ["b"],
        },
        // Condition a sees none of the study's own, so it gets the defaults, once.
        ...defaultPreviewItems("marketplace").map((item, index) =>
          expect.objectContaining({
            ref: `default-${index + 1}`,
            title: item.title,
            conditions: ["a"],
          }),
        ),
      ]);
      expect(await storage.exists(marketplace[0]?.picture as string)).toBe(true);
      // Every other page keeps its defaults.
      expect(items.filter((item) => item.page === "events")).toHaveLength(12);
    });

    // A study as freezeSitePages takes it, in two conditions with two people in the cast.
    const twoConditions = (previewItems: object[]) =>
      ({
        settings: studySettingsSchema.parse({
          schemaVersion: 1,
          slug: "x",
          title: "X",
          site: { name: "X" },
          length: { days: 1 },
          entry: { idParam: "PID", idLabel: "ID", source: "x" },
          conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }, { key: "b" }] },
          flow: [{ step: "feed" }, { step: "exit" }],
          sitePages: true,
        }),
        pages: {},
        actors: [
          { username: "ann", conditions: [], moderator: false },
          { username: "bob", conditions: [], moderator: false },
        ],
        previewItems,
      }) as never;
    const own = (ref: string, conditions: string[]) => ({
      page: "marketplace",
      ref,
      title: `Own ${ref}`,
      subtitle: null,
      badge: null,
      picture: null,
      emoji: "🚲",
      detail: null,
      actor: null,
      conditions,
    });
    const marketplaceOf = (study: { previewItems: { page: string }[] }) =>
      study.previewItems.filter((item) => item.page === "marketplace") as ReturnType<typeof own>[];

    it("a page whose every condition sees items of its own gets no defaults", () => {
      const study = freezeSitePages(twoConditions([own("m1", ["a"]), own("m2", ["b"])]));
      expect(marketplaceOf(study).map(({ ref }) => ref)).toEqual(["m1", "m2"]);
      // An item for every condition covers them all.
      const shared = freezeSitePages(twoConditions([own("m1", [])]));
      expect(marketplaceOf(shared).map(({ ref }) => ref)).toEqual(["m1"]);
    });

    it("works the defaults out again from a version's unchanged copies, without doubling them", () => {
      const first = freezeSitePages(twoConditions([own("m1", ["b"])]));
      const copied = marketplaceOf(first);
      expect(copied).toHaveLength(13);
      // A draft opened from that version holds the copies; saving it again gives the same items.
      const again = freezeSitePages(twoConditions(first.previewItems));
      expect(marketplaceOf(again)).toEqual(copied);
      // Once b's own item is gone, the defaults are for every condition again.
      const without = freezeSitePages(
        twoConditions(first.previewItems.filter((item) => item.ref !== "m1")),
      );
      expect(marketplaceOf(without)).toHaveLength(12);
      expect(marketplaceOf(without).every((item) => item.conditions.length === 0)).toBe(true);
    });

    it("keeps a default item a researcher edited as the study's own", () => {
      const first = freezeSitePages(twoConditions([]));
      const edited = first.previewItems.map((item) =>
        item.page === "marketplace" && item.ref === "default-3"
          ? { ...item, title: "A better bike", conditions: ["a"] }
          : item,
      );
      const study = freezeSitePages(twoConditions(edited));
      const marketplace = marketplaceOf(study);
      expect(marketplace[0]).toMatchObject({ ref: "default-3", title: "A better bike" });
      // Only b sees none of the study's own now, so b gets all twelve defaults. The edited item
      // has kept default-3, and a page's refs are its items' ids, so b's third is default-3-2.
      expect(marketplace.slice(1).map(({ ref }) => ref)).toEqual(
        [1, 2, "3-2", 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `default-${n}`),
      );
      expect(marketplace.slice(1).every((item) => item.conditions.join() === "b")).toBe(true);
      // Saving it again, as a draft opened from that version would, gives the same items.
      expect(marketplaceOf(freezeSitePages(twoConditions(study.previewItems)))).toEqual(
        marketplace,
      );
    });

    it("a study with no cast gives default items no one", () => {
      const study = freezeSitePages({
        settings: studySettingsSchema.parse({
          schemaVersion: 1,
          slug: "x",
          title: "X",
          site: { name: "X" },
          length: { days: 1 },
          entry: { idParam: "PID", idLabel: "ID", source: "x" },
          conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }] },
          flow: [{ step: "feed" }, { step: "exit" }],
          sitePages: true,
        }),
        pages: {},
        actors: [],
        previewItems: [],
      } as never);
      expect(study.previewItems.length).toBeGreaterThan(0);
      expect(study.previewItems.every((item) => item.actor === null)).toBe(true);
    });
  });
});
