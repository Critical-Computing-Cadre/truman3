import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setUpTeam } from "@truman3/accounts";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { eq } from "drizzle-orm";
import { createApp } from "../app.ts";
import { seatEnv } from "../participants/session.ts";
import { worldClock } from "./world-clock.ts";

// What the commons tests share: a database, the API on a clock they move, and a lab with a study
// whose worlds are made on request.

const HOUR = 60 * 60 * 1000;

export async function createCommonsTest(options: { hosted?: boolean; simulation?: boolean } = {}) {
  const database = await createTestDatabase();
  const storage = createStorage(storageConfigFromEnv());
  await storage.ensureBucket();
  const dirs: string[] = [];
  let now = new Date("2027-01-01T00:00:00Z");
  const app = createApp({
    pingDatabase: database.ping,
    db: database.db,
    storage,
    mediaPublicUrl: "http://media.test",
    getClientIp: () => undefined,
    secureCookies: false,
    // A simulation copy's clock answers for the world a request is for, as the server's does.
    clock: options.simulation ? worldClock(() => now) : () => now,
    ...(options.hosted ? { hosted: true } : {}),
    ...(options.simulation ? { simulation: true } : {}),
  });

  const json = (method: string, url: string, headers: Record<string, string>, body?: object) =>
    app.request(url, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  /** A team, its owner signed in, and a study imported for it. */
  async function lab(
    study: {
      worlds?: string;
      beats?: string;
      days?: number;
      extra?: string;
      files?: Record<string, string>;
    } = {},
  ) {
    const id = randomUUID().slice(0, 8);
    const email = `${id}@example.edu`;
    const { teamId, password } = await setUpTeam(database.db, {
      teamName: `lab-${id}`,
      slug: `lab-${id}`,
      email,
      name: "Owner",
    });
    const login = await json("POST", "/admin/login", {}, { email, password });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const slug = `commons-${id}`;
    const dir = mkdtempSync(path.join(tmpdir(), "truman-commons-"));
    dirs.push(dir);
    const files: Record<string, string> = {
      "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Commons test
site: { name: Demo }
length: { days: ${study.days ?? 3} }
worlds: ${study.worlds ?? "{ made: on-request }"}
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: uniform }
  arms: [{ key: none }, { key: few }]
media: { baseUrl: "https://cdn.example.com/m" }
${study.extra ?? ""}
flow: [{ step: feed }, { step: exit }]
`,
      "actors.csv": "username,name,moderator\nann,Ann,yes\n",
      "posts.csv": "id,body,actor,time,condition\np1,hello,ann,-1:00,\n",
      ...(study.beats ? { "beats.yaml": study.beats } : {}),
      ...(study.files ?? {}),
    };
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    const result = await importStudyFolder(database.db, storage, dir, { teamId });
    if (result.status === "failed") {
      throw new Error(result.issues.map((issue) => issue.message).join("\n"));
    }
    const [saved] = await database.db
      .select({ id: schema.studies.id })
      .from(schema.studies)
      .where(eq(schema.studies.slug, slug));
    const admin = (method: string, url: string, body?: object) =>
      json(method, url, { cookie }, body);
    /** Makes a grant for the study and returns its token. */
    const grant = async (name = "test", days?: number) => {
      const response = await admin("POST", `/admin/studies/${saved?.id}/commons-grants`, {
        name,
        ...(days ? { days } : {}),
      });
      const made = (await response.json()) as { id: string; token: string };
      return made;
    };
    const launch = () => admin("POST", `/admin/versions/${result.studyVersionId}/launch`);
    const stop = () => admin("POST", `/admin/studies/${saved?.id}/stop`);
    return {
      id,
      teamId,
      slug,
      studyId: saved?.id as string,
      versionId: result.studyVersionId,
      cookie,
      admin,
      grant,
      launch,
      stop,
    };
  }

  /** Calls /commons/v0 with a grant. */
  const commons = (token: string) => (method: string, url: string, body?: object) =>
    json(method, `/commons/v0${url}`, token ? { authorization: `Bearer ${token}` } : {}, body);

  /** What a world is asked for with, opening `opensIn` hours from now. */
  const newWorld = (slug: string, overrides: Record<string, unknown> = {}, opensIn = -1 / 3600) => {
    const opens = now.getTime() + opensIn * HOUR;
    return {
      studyVersion: `${slug}@1`,
      arm: "none",
      size: 4,
      opensAt: new Date(opens).toISOString(),
      arrivalsCloseAt: new Date(opens + 12 * HOUR).toISOString(),
      closesAt: new Date(opens + 48 * HOUR).toISOString(),
      ...overrides,
    };
  };

  /** Enters a study as a new person, or the same one again with their ID. */
  const enter = (slug: string, link?: string, externalId = `p-${randomUUID()}`) =>
    json("POST", `/studies/${slug}/enter`, {}, { externalId, ...(link ? { link } : {}) });

  /** Someone who arrived through a join link, and what they can do as a participant. */
  const person = async (slug: string, link?: string, externalId?: string) => {
    const entered = await enter(slug, link, externalId);
    const cookie = cookieOf(entered);
    const post = (text: string) => {
      const form = new FormData();
      form.set("clientEventId", randomUUID());
      form.set("occurredAt", now.toISOString());
      form.set("body", text);
      return app.request("/posts", { method: "POST", headers: { cookie }, body: form });
    };
    const get = async <T>(url: string) =>
      (await (await app.request(url, { headers: { cookie } })).json()) as T;
    return {
      status: entered.status,
      cookie,
      post,
      get,
      flow: () => get<{ step: string; paused?: boolean }>("/me/flow"),
      feed: () => app.request("/feed", { headers: { cookie } }),
    };
  };

  /**
   * Calls the participant routes as a seat, the way the commons routes do inside the server: with
   * the seat named in the request's env, which nothing coming from outside can set.
   */
  const asSeat = (seatId: string) => {
    const env = seatEnv(seatId);
    const meta = () => ({ clientEventId: randomUUID(), occurredAt: now.toISOString() });
    const send = (method: string, url: string, body?: object) =>
      app.request(
        url,
        {
          method,
          headers: body ? { "content-type": "application/json" } : {},
          ...(body ? { body: JSON.stringify({ ...meta(), ...body }) } : {}),
        },
        env,
      );
    const post = (text: string) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({ ...meta(), body: text })) {
        form.set(key, value);
      }
      return app.request("/posts", { method: "POST", body: form }, env);
    };
    return { send, post, get: (url: string) => app.request(url, {}, env) };
  };

  return {
    app,
    db: database.db,
    asSeat,
    person,
    json,
    lab,
    commons,
    newWorld,
    enter,
    now: () => now,
    setNow: (date: Date) => {
      now = date;
    },
    /** Moves the clock forward. */
    wait: (hours: number) => {
      now = new Date(now.getTime() + hours * HOUR);
    },
    destroy: async () => {
      storage.close();
      await database.destroy();
      for (const dir of dirs) {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export const cookieOf = (response: Response) =>
  (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

export type CommonsTest = Awaited<ReturnType<typeof createCommonsTest>>;
