import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { loadEnvFile } from "node:process";
import { Readable } from "node:stream";
import { DeleteBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clientConfig, createStorage, storageConfigFromEnv } from "./index.ts";

// Against the local S3-compatible storage, as the API and the import use it.
const envFile = path.resolve(import.meta.dirname, "../../../.env");
if (existsSync(envFile)) {
  loadEnvFile(envFile);
}
const storage = createStorage(storageConfigFromEnv());
const prefix = `itest/${randomUUID()}/`;
const bytes = new Uint8Array(Array.from({ length: 1000 }, (_, i) => i % 251));

beforeAll(async () => {
  await storage.ensureBucket();
  await storage.put(`${prefix}file`, bytes, "application/octet-stream");
});
afterAll(async () => {
  await storage.deletePrefix(prefix);
  storage.close();
});

describe("storage, for videos", () => {
  it("reads part of a file, and none past its end", async () => {
    expect(await storage.getRange(`${prefix}file`, 10, 5)).toEqual(bytes.slice(10, 15));
    expect(await storage.getRange(`${prefix}file`, 995, 100)).toEqual(bytes.slice(995));
    expect(await storage.getRange(`${prefix}file`, 5000, 10)).toEqual(new Uint8Array());
  });

  it("says how big a file is", async () => {
    expect(await storage.size(`${prefix}file`)).toBe(1000);
    expect(await storage.size(`${prefix}missing`)).toBeNull();
  });

  it("stores a stream, and copies it with a type of its own", async () => {
    await storage.putStream(
      `${prefix}streamed`,
      Readable.from([bytes.slice(0, 600), bytes.slice(600)]),
      1000,
      "application/octet-stream",
    );
    await storage.copy(`${prefix}streamed`, `${prefix}copied.mp4`, "video/mp4");
    expect(await storage.getRange(`${prefix}copied.mp4`, 0, 1000)).toEqual(bytes);
  });

  it("gives up on a stream that breaks partway, rather than wait for the rest of it", async () => {
    const breaks = Readable.from(
      (async function* () {
        yield bytes.slice(0, 600);
        throw new Error("The connection was cut.");
      })(),
    );
    await expect(
      storage.putStream(`${prefix}broken`, breaks, 1000, "application/octet-stream"),
    ).rejects.toThrow();
    expect(await storage.exists(`${prefix}broken`)).toBe(false);
  }, 10_000);

  it("stops reading a stream when storage can't be reached", async () => {
    let given = 0;
    const endless = new Readable({
      read() {
        given += 1;
        this.push(bytes);
      },
    });
    // Nothing listens on this port.
    const nowhere = createStorage({ ...storageConfigFromEnv(), endpoint: "http://127.0.0.1:9" });
    try {
      await expect(
        nowhere.putStream("file", endless, 1000, "application/octet-stream"),
      ).rejects.toThrow();
    } finally {
      nowhere.close();
    }
    expect(endless.destroyed).toBe(true);
    const then = given;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(given).toBe(then);
  }, 10_000);

  it("doesn't wait on a stream that had already broken", async () => {
    const broken = new Readable({ read() {} });
    broken.on("error", () => {});
    broken.destroy(new Error("The connection was cut."));
    await new Promise((resolve) => setImmediate(resolve));
    await expect(
      storage.putStream(`${prefix}broken`, broken, 1000, "application/octet-stream"),
    ).rejects.toThrow();
  }, 10_000);
});

describe("storage's bucket", () => {
  it("is made once when test files ask for it at the same moment", async () => {
    const config = { ...storageConfigFromEnv(), bucket: `itest-${randomUUID()}` };
    const fresh = Array.from({ length: 4 }, () => createStorage(config));
    try {
      await Promise.all(fresh.map((s) => s.ensureBucket()));
    } finally {
      for (const s of fresh) s.close();
      const client = new S3Client(clientConfig(config));
      await client.send(new DeleteBucketCommand({ Bucket: config.bucket }));
      client.destroy();
    }
  });
});
