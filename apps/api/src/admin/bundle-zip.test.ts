import type { BundleParts } from "@truman3/drafts";
import { describe, expect, it } from "vitest";
import { bundleZip } from "./bundle-zip.ts";

const storage = { get: async () => null };
const parts = (items: unknown[], text = "{}", bytes = 10) =>
  ({
    bundle: { items, media: [{ key: "media/a.png", bytes }] },
    files: new Map([["study.json", new TextEncoder().encode(text)]]),
  }) as unknown as BundleParts;

describe("making a bundle's zip", () => {
  it("refuses one that couldn't be loaded again, before anything's sent", () => {
    const tooMuch = { error: "This study has too much in it for a bundle." };
    expect(bundleZip(storage, parts(Array.from({ length: 375_001 }, () => 1)))).toEqual(tooMuch);
    expect(bundleZip(storage, parts([], " ".repeat(10 * 1024 * 1024 + 1)))).toEqual(tooMuch);
    expect(bundleZip(storage, parts([], "{}", 5 * 1024 ** 3))).toEqual({
      error: "This study's pictures and videos are more than 4 GB, too much for one zip file.",
    });
    expect(bundleZip(storage, parts([1, 2]))).toMatchObject({ length: expect.any(Number) });
  });
});
