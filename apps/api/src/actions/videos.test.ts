import type { Readable } from "node:stream";
import type { Storage } from "@truman3/storage";
import { describe, expect, it } from "vitest";
import { storeStudyVideo } from "./videos.ts";

/** Storage that reads what it's given, as the real one does, and says what was left behind. */
function memoryStorage() {
  const kept = new Map<string, number>();
  const storage = {
    putStream: async (key: string, body: Readable) => {
      let bytes = 0;
      kept.set(key, bytes);
      for await (const chunk of body) {
        bytes += (chunk as Uint8Array).length;
        kept.set(key, bytes);
      }
    },
    delete: async (key: string) => {
      kept.delete(key);
    },
  } as unknown as Storage;
  return { storage, kept };
}

describe("a video that stops arriving partway", () => {
  // Nothing listened for this, so it was an uncaught error, and server.ts ends the process on one.
  it("is refused, and what did arrive is deleted", async () => {
    const { storage, kept } = memoryStorage();
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls === 1) {
          controller.enqueue(new Uint8Array(4096));
        } else {
          controller.error(new Error("aborted"));
        }
      },
    });

    expect(await storeStudyVideo(storage, body, 100_000)).toEqual({
      ok: false,
      reason: "It didn't arrive whole. Try again.",
    });
    expect(kept.size).toBe(0);
  });

  it("is refused if it's bigger than it said, and the rest isn't read", async () => {
    const { storage, kept } = memoryStorage();
    let stopped = false;
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(4096)),
      cancel: () => {
        stopped = true;
      },
    });

    expect((await storeStudyVideo(storage, body, 10_000)).ok).toBe(false);
    expect(kept.size).toBe(0);
    expect(stopped).toBe(true);
  });
});
