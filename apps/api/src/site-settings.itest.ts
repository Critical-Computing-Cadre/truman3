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

/**
 * Two conditions on a short-posts site, whose Notifications page has a `likes` switch and a `from`
 * choice. `treatment` has Notifications hidden, and likes off only so a test can tell who's in it.
 * By default a thank-you page after the feed is where the debrief goes; `flow` changes that.
 */
async function study(options: { flow?: string; debriefInSurvey?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-site-settings-"));
  dirs.push(dir);
  const slug = `site-settings-${randomUUID().slice(0, 8)}`;
  const flow =
    options.flow ??
    "[{ step: feed, finishAfterMinutes: 0 }, { step: page, page: pages/thanks.md }, { step: exit }]";
  const files: Record<string, string> = {
    "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Site settings
site: { name: Demo }
sitePages: true
${options.debriefInSurvey ? "debriefInSurvey: The survey says which settings were part of it." : ""}
length: { days: 2 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: blocked, blockSize: 2 }
  arms:
    - key: control
    - key: treatment
      platform: { features: { likes: false } }
platform: { style: mixed, layout: short-posts }
media: { baseUrl: "https://cdn.example.com/m" }
flow: ${flow}
`,
    "pages/thanks.md": "Thanks for taking part.",
    "site-pages/notifications.treatment.yaml": "hide: true\n",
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

type Flow = { features: Record<string, boolean>; position: number; pageText: string | null };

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

/** Moves someone on from the step they're on, and says what the next one shows. */
async function moveOn(cookie: string) {
  const { position } = await flowOf(cookie);
  const response = await call(cookie, "POST", "/me/flow/advance", {
    clientEventId: randomUUID(),
    occurredAt: new Date().toISOString(),
    position,
  });
  expect(response.status).toBe(200);
  return (await flowOf(cookie)).pageText;
}

const choicesFor = async (slug: string) =>
  database.db
    .select({ setting: schema.siteSettingChoices.setting, value: schema.siteSettingChoices.value })
    .from(schema.siteSettingChoices)
    .innerJoin(
      schema.participants,
      eq(schema.participants.id, schema.siteSettingChoices.participantId),
    )
    .innerJoin(schema.studies, eq(schema.studies.id, schema.participants.studyId))
    .where(eq(schema.studies.slug, slug));

const eventsFor = async (slug: string) =>
  (
    await database.db
      .select({ payload: schema.events.payload })
      .from(schema.events)
      .innerJoin(schema.participants, eq(schema.participants.id, schema.events.participantId))
      .innerJoin(schema.studies, eq(schema.studies.id, schema.participants.studyId))
      .where(
        and(eq(schema.studies.slug, slug), eq(schema.events.type, "site_page.setting_changed")),
      )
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

type SettingsAnswer = {
  kind: "settings";
  key: string;
  title: string;
  groups: { title: string | null; settings: { key: string; kind: string }[] }[];
  values: Record<string, boolean | string>;
};

describe("settings site pages", () => {
  it("shows the defaults, then what they chose, and records the change", async () => {
    const slug = await study();
    const { control } = await oneInEach(slug);

    const before = (await (
      await call(control, "GET", "/site/notifications")
    ).json()) as SettingsAnswer;
    expect(before).toMatchObject({
      kind: "settings",
      key: "notifications",
      title: "Notifications",
    });
    expect(before.groups.flatMap(({ settings }) => settings.map(({ key }) => key))).toContain(
      "likes",
    );
    expect(before.values).toMatchObject({ likes: true, from: "Everyone" });

    const response = await call(control, "PUT", "/site/notifications/settings/likes", {
      value: false,
    });
    expect(response.status).toBe(204);

    const after = (await (
      await call(control, "GET", "/site/notifications")
    ).json()) as SettingsAnswer;
    expect(after.values).toMatchObject({ likes: false, from: "Everyone" });
    expect(await eventsFor(slug)).toEqual([
      { page: "notifications", setting: "likes", from: true, to: false },
    ]);
    expect(await choicesFor(slug)).toEqual([{ setting: "likes", value: false }]);
  });

  it("a written page says it's written", async () => {
    const { control } = await oneInEach(await study());

    expect(await (await call(control, "GET", "/site/about")).json()).toMatchObject({
      kind: "written",
      key: "about",
    });
  });

  it("a choice that isn't offered is refused", async () => {
    const slug = await study();
    const { control, treatment } = await oneInEach(slug);

    const put = (cookie: string, setting: string, value: boolean | string) =>
      call(cookie, "PUT", `/site/notifications/settings/${setting}`, { value });
    expect((await put(control, "from", "Maybe")).status).toBe(400);
    expect((await put(control, "likes", "yes")).status).toBe(400);
    expect((await put(control, "nothing-here", true)).status).toBe(404);
    expect((await put(treatment, "likes", false)).status).toBe(404);
    expect((await call(treatment, "GET", "/site/notifications")).status).toBe(404);

    expect(await choicesFor(slug)).toEqual([]);
    expect(await eventsFor(slug)).toEqual([]);
  });

  it("setting the same value again records nothing", async () => {
    const slug = await study();
    const { control } = await oneInEach(slug);

    for (const _ of [1, 2]) {
      const response = await call(control, "PUT", "/site/notifications/settings/likes", {
        value: false,
      });
      expect(response.status).toBe(204);
    }
    // What it already was, by default, isn't a change either.
    await call(control, "PUT", "/site/notifications/settings/from", { value: "Everyone" });

    expect(await choicesFor(slug)).toEqual([{ setting: "likes", value: false }]);
    expect(await eventsFor(slug)).toEqual([
      { page: "notifications", setting: "likes", from: true, to: false },
    ]);
  });
});

describe("the debrief in the flow", () => {
  it("ends the page after the feed, naming the condition's own pages", async () => {
    const { control, treatment } = await oneInEach(await study());

    const controlText = await moveOn(control);
    expect(controlText).toMatch(/^Thanks for taking part\.\n\nSome settings on Demo, such as /);
    expect(controlText).toContain("Notifications");
    expect(
      controlText?.endsWith(
        "were part of the study and didn't change anything on the site, for you or anyone else.",
      ),
    ).toBe(true);
    const treatmentText = await moveOn(treatment);
    expect(treatmentText).toMatch(/^Thanks for taking part\.\n\nSome settings on Demo, such as /);
    expect(treatmentText).not.toContain("Notifications");
  });

  it("isn't there when the survey says it instead", async () => {
    const { control } = await oneInEach(await study({ debriefInSurvey: true }));

    expect(await moveOn(control)).toBe("Thanks for taking part.");
  });

  it("is the exit's message, or ends it, when there's no page after the feed", async () => {
    const alone = await oneInEach(
      await study({ flow: "[{ step: feed, finishAfterMinutes: 0 }, { step: exit }]" }),
    );
    const text = await moveOn(alone.control);
    expect(text).toMatch(/^Some settings on Demo, such as .*Notifications/);
    expect(text).not.toContain("\n");

    const withMessage = await oneInEach(
      await study({
        flow: "[{ step: feed, finishAfterMinutes: 0 }, { step: exit, message: A survey is next. }]",
      }),
    );
    expect(await moveOn(withMessage.control)).toMatch(
      /^A survey is next\.\n\nSome settings on Demo, such as /,
    );
  });

  it("only the last page after the feed has it", async () => {
    const { control } = await oneInEach(
      await study({
        flow: "[{ step: page, page: pages/thanks.md }, { step: feed, finishAfterMinutes: 0 }, { step: page, page: pages/thanks.md }, { step: page, page: pages/thanks.md }, { step: exit, message: Bye. }]",
      }),
    );
    expect((await flowOf(control)).pageText).toBe("Thanks for taking part.");
    await moveOn(control);
    expect(await moveOn(control)).toBe("Thanks for taking part.");
    expect(await moveOn(control)).toMatch(/^Thanks for taking part\.\n\nSome settings on Demo/);
    expect(await moveOn(control)).toBe("Bye.");
  });
});
