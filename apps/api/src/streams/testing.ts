import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setUpTeam } from "@truman3/accounts";
import { schema } from "@truman3/db";
import { createTestDatabase } from "@truman3/db/testing";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { eq } from "drizzle-orm";
import { createApp } from "../app.ts";
import {
  hashSessionToken,
  loadParticipantContext,
  type PersonContext,
} from "../participants/session.ts";

// What the live stream tests share: a database, the API on a clock they move, and a launched
// live stream study with a few streams in it.

const MINUTE = 60 * 1000;

/**
 * A tiny real MP4 that says it's this long. Only the length in its header is changed, which is
 * all the server reads, so a test can have a half-hour stream without a half-hour file.
 */
export function videoOf(seconds: number): Uint8Array {
  const bytes = new Uint8Array(
    readFileSync(
      path.resolve(import.meta.dirname, "../../../../packages/core/src/video-fixtures/h264.mp4"),
    ),
  );
  const at = Buffer.from(bytes).indexOf("mvhd") + 4;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (at < 4 || bytes[at] !== 0) {
    throw new Error("The test video isn't laid out as expected.");
  }
  view.setUint32(at + 16, view.getUint32(at + 12) * seconds);
  return bytes;
}

/** The streams the test study has, as posts.csv rows. Each video is made to be 30 minutes long. */
export const POSTS = [
  "id,title,body,actor,time,video,streamVisit,streamMinutesIn,streamViewersFrom,streamViewersTo,streamCategory,condition",
  "launch,Launch day,,ann,0:00,launch.mp4,1,12,900,1400,Science,",
  "soon,Starting soon,,ben,0:00,soon.mp4,1,-4,50,80,Just chatting,",
  "later,Second day,,ann,0:00,later.mp4,2,0,300,,Science,",
  "",
].join("\n");

export async function createStreamsTest() {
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
    clock: () => now,
  });

  const cookies = new WeakMap<object, string>();

  /** A launched live stream study, in one condition unless told otherwise. */
  async function study(
    options: {
      arms?: string;
      extra?: string;
      posts?: string;
      /** A chat.csv, for the streams' scripted chat. */
      chat?: string;
      /** The platform's features, as YAML, such as `{ removal: true }`. */
      features?: string;
      /** A beats.yaml. */
      beats?: string;
      /** How long a video says it is, by file name, in seconds. */
      seconds?: Record<string, number>;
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
    const slug = `streams-${id}`;
    const dir = mkdtempSync(path.join(tmpdir(), "truman-streams-"));
    dirs.push(dir);
    const files: Record<string, string> = {
      "study.yaml": `
schemaVersion: 1
slug: ${slug}
title: Streams test
site: { name: Demo }
length: { days: 3 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions:
  assignment: { method: uniform }
  arms: ${options.arms ?? "[{ key: a }]"}
platform: { style: mixed, template: liveStream${options.features ? `, features: ${options.features}` : ""} }
flow: [{ step: feed }, { step: exit }]
${options.extra ?? ""}
`,
      "actors.csv":
        "username,name,bio,followers\nann,Ann,Rockets and coffee,1200\nben,Ben,,40\ncal,Cal,,\n",
      "posts.csv": options.posts ?? POSTS,
      ...(options.chat ? { "chat.csv": options.chat } : {}),
      ...(options.beats ? { "beats.yaml": options.beats } : {}),
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      writeFileSync(path.join(dir, name), text);
    }
    // Each stream's video is half an hour long, unless a test says otherwise.
    mkdirSync(path.join(dir, "media/posts"), { recursive: true });
    for (const [, name] of (files["posts.csv"] as string).matchAll(/,([\w-]+\.mp4),/g)) {
      const video = videoOf(options.seconds?.[name as string] ?? 1800);
      // A byte of difference, so two videos of the same length aren't stored as one.
      const unique = new Uint8Array([...video, ...new TextEncoder().encode(`${id}${name}`)]);
      writeFileSync(path.join(dir, "media/posts", name as string), unique);
    }
    const result = await importStudyFolder(database.db, storage, dir, { teamId });
    if (result.status === "failed") {
      throw new Error(result.issues.map((issue) => issue.message).join("\n"));
    }
    const login = await app.request("/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    await app.request(`/admin/versions/${result.studyVersionId}/launch`, {
      method: "POST",
      headers: { cookie },
    });
    /** Calls the admin API as the study's researcher. */
    const admin = (method: string, url: string, body?: object) =>
      app.request(url, {
        method,
        headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    cookies.set(admin, cookie);
    return { slug, versionId: result.studyVersionId, admin };
  }

  /** Someone who has entered a study, and what they can ask for. */
  async function person(slug: string) {
    const entered = await app.request(`/studies/${slug}/enter`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ externalId: `p-${randomUUID()}` }),
    });
    const cookie = (entered.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const token = cookie.replace(/^session=/, "");
    const get = async <T>(url: string) =>
      (await (await app.request(url, { headers: { cookie } })).json()) as T;
    const post = (url: string, body: object = {}) =>
      app.request(url, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          clientEventId: randomUUID(),
          occurredAt: now.toISOString(),
          ...body,
        }),
      });
    /** Their acting context, as the routes would load it. */
    const context = async () => {
      const loaded = await loadParticipantContext(database.db, token, now);
      if (!loaded?.participantId) {
        throw new Error("They aren't signed in.");
      }
      return loaded as PersonContext;
    };
    void hashSessionToken;
    return { cookie, get, post, context, status: entered.status };
  }

  return {
    app,
    db: database.db,
    /** The sign-in cookie behind a study's `admin`, for a request it can't make, such as a file. */
    cookieOf: (admin: object) => cookies.get(admin) ?? "",
    study,
    person,
    now: () => now,
    /** Moves the clock forward by minutes, which can be a fraction. */
    wait: (minutes: number) => {
      now = new Date(now.getTime() + minutes * MINUTE);
    },
    contentOf: (versionId: string) =>
      database.db.select().from(schema.content).where(eq(schema.content.studyVersionId, versionId)),
    destroy: async () => {
      storage.close();
      await database.destroy();
      for (const dir of dirs) {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export type StreamsTest = Awaited<ReturnType<typeof createStreamsTest>>;
