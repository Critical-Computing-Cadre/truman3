import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { and, eq } from "drizzle-orm";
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
      "m3,Old chair,,$5,,🪑,,ann,control",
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
          title: "Old chair",
          subtitle: null,
          badge: "$5",
          pictureUrl: null,
          emoji: "🪑",
          detail: null,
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
});
