import net from "node:net";
import { serve } from "@hono/node-server";
import { Refusal } from "@truman3/core";
import type { Database } from "@truman3/db";
import type { Storage } from "@truman3/storage";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { BIG_REQUEST_BYTES, MAX_JSON_BYTES } from "./body-limits.ts";

/** None of these get as far as the database: they're refused first, or nobody's signed in. */
const appFor = (getClientIp: () => string | undefined) =>
  createApp({
    pingDatabase: async () => {},
    db: {} as Database,
    storage: {} as Storage,
    mediaPublicUrl: "http://media.test",
    getClientIp,
    secureCookies: true,
  });
const app = appFor(() => undefined);

const MB = 1024 * 1024;
const draft = "/admin/drafts/00000000-0000-4000-8000-000000000000";

/** A body with no stated size that goes on forever, and how much of it has been read. */
function endless() {
  let read = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      read += 64 * 1024;
      controller.enqueue(new Uint8Array(64 * 1024).fill(0x20));
    },
  });
  return { body, read: () => read };
}

const send = (path: string, init: RequestInit & { duplex?: "half" }) =>
  app.request(path, { method: "POST", duplex: "half", ...init } as RequestInit);

describe("how much the API reads of a request", () => {
  it("refuses one that says it's too big, before anything else about it", async () => {
    const response = await send("/admin/login", {
      headers: {
        "content-type": "application/json",
        "content-length": String(MAX_JSON_BYTES + 1),
      },
      body: "{}",
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: "That's too big. This can take up to 2 MB.",
    });
  });

  it.each(["/admin/login", "/api/admin/login", "/admin/apply", "/studies/any/enter", "/events"])(
    "stops reading one that doesn't say, once it's too big: %s",
    async (path) => {
      const { body, read } = endless();
      const response = await send(path, { headers: { "content-type": "application/json" }, body });
      expect(response.status).toBe(413);
      expect(read()).toBeLessThan(MAX_JSON_BYTES + MB);
    },
  );

  it("refuses in the commons API's own form, which its callers read", async () => {
    const { body } = endless();
    const response = await send("/commons/v0/worlds", {
      headers: { "content-type": "application/json" },
      body,
    });
    expect(response.status).toBe(413);
    expect(Refusal.parse(await response.json())).toEqual({
      error: "invalid",
      message: "That's too big. This can take up to 2 MB.",
    });
  });

  it.each([
    "/posts",
    "/api/posts",
    "/stories",
    "/me/profile",
    "/admin/bundles",
    `${draft}/images`,
    `${draft}/captions`,
    `${draft}/sheets`,
    `/api${draft}/sheets`,
  ])("asks who's uploading before it reads any of it: %s", async (path) => {
    const { body, read } = endless();
    const response = await send(path, {
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body,
    });
    expect(response.status).toBe(401);
    // A stream fills its own small buffer when it's made. The API took none of it.
    expect(read()).toBeLessThanOrEqual(128 * 1024);
  });
});

describe("over a real connection", () => {
  let server: ReturnType<typeof serve> | undefined;
  afterEach(() => {
    server?.close();
  });
  const listen = () =>
    new Promise<number>((resolve) => {
      server = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, ({ port }) =>
        resolve(port),
      );
    });

  it("answers someone who sends too much, whether or not they said how much", async () => {
    const port = await listen();
    const big = new Uint8Array(3 * MB).fill(0x20);
    for (const body of [big, new Blob([big]).stream()]) {
      const response = await fetch(`http://127.0.0.1:${port}/api/admin/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit);
      expect(response.status).toBe(413);
      expect(await response.json()).toHaveProperty("error");
    }
  });

  it("doesn't wait for the rest of a body that's refused by its stated size", async () => {
    const port = await listen();
    const answer = await new Promise<string>((resolve, reject) => {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.write(
          "POST /admin/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 900000000\r\n\r\n{",
        );
      });
      socket.once("data", (data) => {
        resolve(data.toString());
        socket.destroy();
      });
      socket.once("error", reject);
    });
    expect(answer).toMatch(/^HTTP\/1\.1 413 /);
  });
});

describe("how much the API holds of many requests at once", () => {
  let from = "";
  /** Starts requests that say how big they are and never finish, all from one address. */
  function start(app: ReturnType<typeof appFor>, address: string, count: number, bytes: number) {
    from = address;
    const off = new AbortController();
    const answers = Array.from({ length: count }, () => {
      const body = new ReadableStream<Uint8Array>({
        start: (controller) =>
          off.signal.addEventListener("abort", () => controller.error(new Error("gone"))),
      });
      return Promise.resolve(
        app.request("/admin/login", {
          method: "POST",
          headers: { "content-type": "application/json", "content-length": String(bytes) },
          body,
          duplex: "half",
        } as RequestInit),
      ).catch(() => null);
    });
    return { answers, stop: () => off.abort() };
  }
  const small = (app: ReturnType<typeof appFor>, address: string, bytes = 2) => {
    from = address;
    return app.request("/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(bytes) },
      body: "{}",
    });
  };

  it("asks one address to wait, and not the others or anyone sending a little", async () => {
    const app = appFor(() => from);
    const held = start(app, "1.1.1.1", 4, MAX_JSON_BYTES);
    const refused = await small(app, "1.1.1.1", MAX_JSON_BYTES);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("30");
    expect(await refused.json()).toEqual({
      error: "The server is busy with other uploads. Please try again in a minute.",
    });
    // Both get as far as the route, which says what's wrong with an empty sign-in.
    expect((await small(app, "1.1.1.1", BIG_REQUEST_BYTES)).status).toBe(400);
    expect((await small(app, "2.2.2.2", MAX_JSON_BYTES)).status).toBe(400);
    held.stop();
    await Promise.all(held.answers);
    // Once they're gone, there's room again.
    expect((await small(app, "1.1.1.1", MAX_JSON_BYTES)).status).toBe(400);
  });

  it("says so in the commons API's own form", async () => {
    const app = appFor(() => from);
    const held = start(app, "1.1.1.1", 4, MAX_JSON_BYTES);
    const response = await app.request("/commons/v0/worlds", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(MAX_JSON_BYTES) },
      body: "{}",
    });
    expect(response.status).toBe(429);
    expect(Refusal.parse(await response.json()).error).toBe("too-many-calls");
    held.stop();
    await Promise.all(held.answers);
  });

  it("counts a request that doesn't say its size as the most it could be", async () => {
    const app = appFor(() => from);
    const held = start(app, "1.1.1.1", 4, MAX_JSON_BYTES);
    const response = await app.request("/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json", "transfer-encoding": "chunked" },
      body: new Blob(["{}"]).stream(),
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(503);
    held.stop();
    await Promise.all(held.answers);
  });
});
