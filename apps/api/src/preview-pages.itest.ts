import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { exportStudy } from "@truman3/study-export";
import { importStudyFolder, launchVersion } from "@truman3/study-import";
import { parse } from "csv-parse/sync";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const storage = createStorage(storageConfigFromEnv());
const dirs: string[] = [];

const ITEMS = "id,title,subtitle,badge,picture,emoji,detail,actor,condition\n";

/**
 * Two conditions on a classic site with its own Marketplace page and items. `treatment` has
 * Marketplace hidden, and likes off only so a test can tell who's in it. A thank-you page after
 * the feed is where the debrief goes.
 */
async function study() {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-preview-pages-"));
  dirs.push(dir);
  const slug = `preview-pages-${randomUUID().slice(0, 8)}`;
  const files: Record<string, string> = {
    "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Preview pages
site: { name: Demo }
sitePages: true
length: { days: 2 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: blocked, blockSize: 2 }
  arms:
    - key: control
    - key: treatment
      platform: { features: { likes: false } }
platform: { style: mixed, layout: classic }
flow: [{ step: feed, finishAfterMinutes: 0 }, { step: page, page: pages/thanks.md }, { step: exit }]
`,
    "pages/thanks.md": "Thanks for taking part.",
    "site-pages/marketplace.yaml": [
      "title: Market",
      'banner: "{feature} on {site} is new"',
      "actions: [Message seller, Save]",
      "notice: Nothing is for sale on {site} yet.",
      "",
    ].join("\n"),
    "site-pages/marketplace.treatment.yaml": "hide: true\n",
    "site-pages/marketplace.csv": [
      `${ITEMS}m1,Blue bike,Lightly used,$40,bike.jpg,,Rides well.,bob,`,
      "m2,Red lamp,,$15,,💡,,,treatment",
      "m3,Old {site} chair,From {site},$5,,🪑,Bought at {site}.,ann,control",
      "",
    ].join("\n"),
    "media/site-pages/bike.jpg": "a bike",
    "media/actors/bob.jpg": "bob's face",
    "actors.csv": "username,name,picture\nann,Ann,\nbob,Bob,bob.jpg\n",
    "posts.csv": "id,body,actor,time\np1,hello,ann,-1:00\n",
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  const imported = await importStudyFolder(database.db, storage, dir, { launch: true });
  if (imported.status === "failed") {
    throw new Error(imported.issues.map((issue) => issue.message).join("\n"));
  }
  return slug;
}

/**
 * Launches a copy of the study's version without the files of one preview page, as a version saved
 * before preview pages has none. A saved version can't change, so this is a new one, with the
 * same conditions, assignment counter and cast, saved directly.
 */
async function launchWithout(slug: string, key: string) {
  const db = database.db;
  const [study] = await db.select().from(schema.studies).where(eq(schema.studies.slug, slug));
  const [version] = await db
    .select()
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.id, study?.liveVersionId as string));
  if (!study || !version) throw new Error("No live version.");
  const pages = Object.fromEntries(
    Object.entries(version.pages as Record<string, string>).filter(
      ([file]) => !file.startsWith(`site-pages/${key}.`),
    ),
  );
  const { id: _id, frozenAt: _frozenAt, ...rest } = version;
  const [copy] = await db
    .insert(schema.studyVersions)
    .values({
      ...rest,
      version: version.version + 1,
      pages,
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
  await launchVersion(db, study.id, copyId, "test");
}

const call = (cookie: string, method: string, url: string, body?: object) =>
  app.request(url, {
    method,
    headers: { "content-type": "application/json", cookie },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

type PreviewAnswer = {
  banner: string | null;
  items: { id: string; pictureUrl: string | null; by: { pictureUrl: string | null } | null }[];
};

type Flow = {
  features: Record<string, boolean>;
  site: { pages: { key: string; kind: string }[] | null; hiddenPages: string[] };
};

const flowOf = async (cookie: string) =>
  (await (await call(cookie, "GET", "/me/flow")).json()) as Flow;

/** Enrolls people until there's one in each condition, since assignment is blocked. */
async function oneInEach(slug: string) {
  const people: Record<string, string> = {};
  for (let i = 0; i < 4 && Object.keys(people).length < 2; i += 1) {
    const response = await app.request(`/studies/${slug}/enter`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ externalId: randomUUID() }),
    });
    const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const { features } = await flowOf(cookie);
    people[features.likes ? "control" : "treatment"] = cookie;
  }
  return people as { control: string; treatment: string };
}

const meta = () => ({ clientEventId: randomUUID(), occurredAt: new Date().toISOString() });

const recorded = async (slug: string, type: string) =>
  (
    await database.db
      .select({ payload: schema.events.payload })
      .from(schema.events)
      .innerJoin(schema.participants, eq(schema.participants.id, schema.events.participantId))
      .innerJoin(schema.studies, eq(schema.studies.id, schema.participants.studyId))
      .where(and(eq(schema.studies.slug, slug), eq(schema.events.type, type)))
  ).map(({ payload }) => payload);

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

describe("preview site pages", () => {
  it("serves the page in their condition, with its items, pictures and sellers", async () => {
    const { control } = await oneInEach(await study());

    const response = await call(control, "GET", "/site/marketplace");
    expect(response.status).toBe(200);
    const page = (await response.json()) as PreviewAnswer;
    expect(page).toEqual({
      kind: "preview",
      key: "marketplace",
      title: "Market",
      look: "cards",
      banner: "Market on Demo is new",
      actions: ["Message seller", "Save"],
      notice: "Nothing is for sale on Demo yet.",
      items: [
        {
          id: "m1",
          title: "Blue bike",
          subtitle: "Lightly used",
          badge: "$40",
          pictureUrl: expect.stringMatching(/^http:\/\/media\.test\/media\/[0-9a-f]{64}\.jpg$/),
          emoji: null,
          detail: "Rides well.",
          by: {
            username: "bob",
            name: "Bob",
            pictureUrl: expect.stringMatching(/^http:\/\/media\.test\/media\/[0-9a-f]{64}\.jpg$/),
          },
        },
        {
          id: "m3",
          title: "Old Demo chair",
          subtitle: "From Demo",
          badge: "$5",
          pictureUrl: null,
          emoji: "🪑",
          detail: "Bought at Demo.",
          by: { username: "ann", name: "Ann", pictureUrl: null },
        },
      ],
    });
    // Nothing a study writes reaches a participant as a placeholder.
    expect(JSON.stringify(page)).not.toMatch(/\{(site|feature)\}/);
    expect(page.items[0]?.pictureUrl).not.toBe(page.items[0]?.by?.pictureUrl);

    const flow = await flowOf(control);
    expect(flow.site.pages).toContainEqual({
      key: "marketplace",
      title: "Market",
      kind: "preview",
    });
    expect(flow.site.hiddenPages).toEqual([]);
  });

  it("a page with the default banner shows the page's title in it", async () => {
    const { control } = await oneInEach(await study());

    const page = (await (await call(control, "GET", "/site/events")).json()) as PreviewAnswer;
    expect(page).toMatchObject({ kind: "preview", key: "events", title: "Events", look: "list" });
    expect(page.banner).toBe("Events is new, and we're still building it. Here's an early look.");
    // The defaults saving copied in, each by someone in the cast.
    expect(page.items).toHaveLength(12);
    expect(page.items[0]).toMatchObject({ id: "default-1", by: { username: "ann" } });
  });

  it("is no page where it's hidden, and the flow says it's hidden there", async () => {
    const { treatment } = await oneInEach(await study());

    expect((await call(treatment, "GET", "/site/marketplace")).status).toBe(404);
    const flow = await flowOf(treatment);
    expect(flow.site.pages?.map(({ key }) => key)).not.toContain("marketplace");
    expect(flow.site.pages?.map(({ key }) => key)).toContain("events");
    expect(flow.site.hiddenPages).toEqual(["marketplace"]);
  });

  it("a version with no file for a page has it neither shown nor hidden", async () => {
    const slug = await study();
    await launchWithout(slug, "marketplace");
    const { control, treatment } = await oneInEach(slug);

    for (const cookie of [control, treatment]) {
      expect((await call(cookie, "GET", "/site/marketplace")).status).toBe(404);
      const flow = await flowOf(cookie);
      const keys = flow.site.pages?.map(({ key }) => key);
      expect(keys).not.toContain("marketplace");
      // Other preview pages are as they were.
      expect(keys).toContain("events");
      expect(flow.site.hiddenPages).toEqual([]);
    }
  });

  it("records opening an item and pressing its buttons", async () => {
    const slug = await study();
    const { control } = await oneInEach(slug);
    const opened = { page: "marketplace", item: "m1", position: 0 };
    const pressed = { page: "marketplace", item: "m1", action: 1, label: "Save" };

    const response = await call(control, "POST", "/events", {
      events: [
        { ...meta(), type: "site_page.item_opened", payload: opened },
        { ...meta(), type: "site_page.action_pressed", payload: pressed },
      ],
    });
    expect(await response.json()).toEqual({ recorded: 2 });
    expect(await recorded(slug, "site_page.item_opened")).toEqual([opened]);
    expect(await recorded(slug, "site_page.action_pressed")).toEqual([pressed]);

    for (const payload of [
      { ...pressed, action: 2 },
      { ...pressed, action: -1 },
    ]) {
      const refused = await call(control, "POST", "/events", {
        events: [{ ...meta(), type: "site_page.action_pressed", payload }],
      });
      expect(refused.status).toBe(400);
    }
    const badPosition = await call(control, "POST", "/events", {
      events: [{ ...meta(), type: "site_page.item_opened", payload: { ...opened, position: -1 } }],
    });
    expect(badPosition.status).toBe(400);
    expect(await recorded(slug, "site_page.action_pressed")).toEqual([pressed]);
  });

  it("exports what each item was, for each version, so an event's item can be looked up", async () => {
    const slug = await study();
    const { control } = await oneInEach(slug);
    await call(control, "POST", "/events", {
      events: [
        {
          ...meta(),
          type: "site_page.item_opened",
          payload: { page: "marketplace", item: "m1", position: 0 },
        },
      ],
    });
    const folder = path.join(mkdtempSync(path.join(tmpdir(), "truman-preview-export-")), "out");
    dirs.push(path.dirname(folder));

    const result = await exportStudy(database.db, slug, folder);

    expect(result.status).toBe("exported");
    const rows = parse(readFileSync(path.join(folder, "preview_items.csv"), "utf8"), {
      columns: true,
    }) as Record<string, string>[];
    expect(rows.filter((row) => row.page === "marketplace")).toEqual([
      {
        study_version: "1",
        page: "marketplace",
        item: "m1",
        title: "Blue bike",
        subtitle: "Lightly used",
        badge: "$40",
        detail: "Rides well.",
        actor: "bob",
        conditions: "",
      },
      expect.objectContaining({
        item: "m2",
        title: "Red lamp",
        actor: "",
        conditions: "treatment",
      }),
      // As the study wrote it: {site} is filled in when a participant sees it.
      expect.objectContaining({ item: "m3", title: "Old {site} chair", conditions: "control" }),
    ]);
    // The defaults saving copied in are there too, by their refs.
    expect(rows.filter((row) => row.page === "events").map(({ item }) => item)).toEqual(
      Array.from({ length: 12 }, (_, index) => `default-${index + 1}`),
    );
    const codebook = readFileSync(path.join(folder, "codebook.md"), "utf8");
    expect(codebook).toContain("### preview_items.csv");
    expect(codebook).toContain("its `item` in preview_items.csv");
  });
});
