import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: ReturnType<typeof createApp>;
const storage = createStorage(storageConfigFromEnv());
const dirs: string[] = [];

/**
 * Three conditions: `control` sees every page, `treatment` has About hidden and its own Help, and
 * `plain` has the `decor` feature off. The treatment has likes off too, only so a test can tell
 * which condition someone is in from their flow.
 */
async function study(sitePages: boolean) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-site-pages-"));
  dirs.push(dir);
  const slug = `site-pages-${randomUUID().slice(0, 8)}`;
  const files: Record<string, string> = {
    "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Site pages
site: { name: Demo, terms: pages/terms.md }
${sitePages ? "sitePages: true" : ""}
length: { days: 2 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: blocked, blockSize: 3 }
  arms:
    - key: control
    - key: treatment
      platform: { features: { likes: false } }
    - key: plain
      platform: { features: { decor: false } }
platform:
  style: mixed
  decor: { add: [{ label: Our story, page: our-story }] }
media: { baseUrl: "https://cdn.example.com/m" }
flow: [{ step: feed }, { step: exit }]
`,
    "pages/terms.md": "Our own terms.",
    "site-pages/about.treatment.md": "---\nhide: true\n---\n",
    "site-pages/help.treatment.md": "Help for people on {site}, in the treatment.",
    "site-pages/our-story.md": "How {site} began.",
    "actors.csv": "username,name\nann,Ann\n",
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

type Flow = {
  features: Record<string, boolean>;
  decor: { add: string[]; pages: Record<string, string> };
  site: {
    hasTerms: boolean;
    pages: { key: string; title: string; kind: "written" | "settings" }[] | null;
  };
};

const flowOf = async (cookie: string) =>
  (await (await call(cookie, "GET", "/me/flow")).json()) as Flow;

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
    const { features } = await flowOf(cookie);
    people[!features.decor ? "plain" : features.likes ? "control" : "treatment"] = cookie;
  }
  return people as { control: string; treatment: string; plain: string };
}

const meta = () => ({ clientEventId: randomUUID(), occurredAt: new Date().toISOString() });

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

describe("written site pages", () => {
  it("a hidden page isn't there for that condition", async () => {
    const { control, treatment } = await oneInEach(await study(true));

    const about = await call(control, "GET", "/site/about");
    expect(about.status).toBe(200);
    expect(await about.json()).toMatchObject({ key: "about", title: "About Demo" });
    expect((await call(treatment, "GET", "/site/about")).status).toBe(404);

    const keys = async (cookie: string) => (await flowOf(cookie)).site.pages?.map(({ key }) => key);
    expect(await keys(control)).toContain("about");
    expect(await keys(treatment)).not.toContain("about");
    expect(await keys(treatment)).toContain("help");
  });

  it("serves a condition's own version, with the site's name filled in", async () => {
    const { control, treatment } = await oneInEach(await study(true));

    expect(await (await call(treatment, "GET", "/site/help")).json()).toEqual({
      kind: "written",
      key: "help",
      title: "Help",
      text: "Help for people on Demo, in the treatment.",
    });
    const help = (await (await call(control, "GET", "/site/help")).json()) as { text: string };
    expect(help.text).not.toContain("treatment");
    expect(help.text).not.toContain("{site}");
  });

  it("serves a page the study's own menu item opens", async () => {
    const { control } = await oneInEach(await study(true));

    expect(await (await call(control, "GET", "/site/our-story")).json()).toEqual({
      kind: "written",
      key: "our-story",
      title: "Our story",
      text: "How Demo began.",
    });
    const flow = await flowOf(control);
    expect(flow.site.pages).toContainEqual({
      key: "our-story",
      title: "Our story",
      kind: "written",
    });
    // The menu item says which page it opens, so the app doesn't have to match it by title.
    expect(flow.decor).toMatchObject({ add: ["Our story"], pages: { "Our story": "our-story" } });
    expect((await call(control, "GET", "/site/Not_A_Key")).status).toBe(400);
    expect((await call(control, "GET", "/site/nothing-here")).status).toBe(404);
  });

  it("with decor off, only the study's own terms and privacy show", async () => {
    const { plain } = await oneInEach(await study(true));

    expect((await call(plain, "GET", "/site/help")).status).toBe(404);
    expect((await call(plain, "GET", "/site/our-story")).status).toBe(404);
    const terms = await call(plain, "GET", "/site/terms");
    expect(terms.status).toBe(200);
    expect(await terms.json()).toMatchObject({ text: "Our own terms." });
    // The study's own terms page shows, so it's listed; nothing else is.
    expect((await flowOf(plain)).site.pages).toEqual([
      { key: "terms", title: "Terms", kind: "written" },
    ]);
  });

  it("a study saved without site pages works as before", async () => {
    const { control } = await oneInEach(await study(false));

    const flow = await flowOf(control);
    expect(flow.site.pages).toBeNull();
    expect(flow.site.hasTerms).toBe(true);
    expect((await call(control, "GET", "/site/about")).status).toBe(404);
    expect((await call(control, "GET", "/site/our-story")).status).toBe(404);
    expect((await call(control, "GET", "/site/privacy")).status).toBe(404);
    const terms = await call(control, "GET", "/site/terms");
    expect(terms.status).toBe(200);
    expect(await terms.json()).toMatchObject({ text: "Our own terms." });
  });

  it("records opening and leaving a page", async () => {
    const { control } = await oneInEach(await study(true));
    const opened = { page: "about", kind: "written", from: "settings" };
    const left = { page: "about", kind: "written", ms: 4200, scrolled: 0.5 };

    const response = await call(control, "POST", "/events", {
      events: [
        { ...meta(), type: "site_page.opened", payload: opened },
        { ...meta(), type: "site_page.left", payload: left },
      ],
    });
    expect(await response.json()).toEqual({ recorded: 2 });

    const recorded = async (type: string) =>
      (
        await database.db
          .select({ payload: schema.events.payload })
          .from(schema.events)
          .where(eq(schema.events.type, type))
      ).map(({ payload }) => payload);
    expect(await recorded("site_page.opened")).toEqual([opened]);
    expect(await recorded("site_page.left")).toEqual([left]);

    const tooFar = { ...left, scrolled: 1.5 };
    const refused = await call(control, "POST", "/events", {
      events: [{ ...meta(), type: "site_page.left", payload: tooFar }],
    });
    expect(refused.status).toBe(400);
    const longFrom = { ...opened, from: "x".repeat(81) };
    const tooLong = await call(control, "POST", "/events", {
      events: [{ ...meta(), type: "site_page.opened", payload: longFrom }],
    });
    expect(tooLong.status).toBe(400);

    const atLimit = { ...opened, from: "x".repeat(80) };
    const accepted = await call(control, "POST", "/events", {
      events: [{ ...meta(), type: "site_page.opened", payload: atLimit }],
    });
    expect(await accepted.json()).toEqual({ recorded: 1 });

    for (const payload of [
      { ...left, ms: -1 },
      { ...left, page: "x".repeat(81) },
    ]) {
      const refusedLeft = await call(control, "POST", "/events", {
        events: [{ ...meta(), type: "site_page.left", payload }],
      });
      expect(refusedLeft.status).toBe(400);
    }
  });
});
