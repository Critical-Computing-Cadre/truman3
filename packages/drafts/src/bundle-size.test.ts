import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BUNDLE_FORMAT, BUNDLE_FORMAT_VERSION, readBundle } from "./bundle.ts";

describe("a bundle with far more in it than a study has", () => {
  const read = (fields: object) =>
    readBundle(
      new Map([
        [
          "study.json",
          new TextEncoder().encode(
            JSON.stringify({
              format: BUNDLE_FORMAT,
              formatVersion: BUNDLE_FORMAT_VERSION,
              ...fields,
            }),
          ),
        ],
      ]),
    );
  const tooMuch = {
    problem: "not-a-bundle",
    message: "This bundle has far more in it than a study can.",
  };

  it("is refused before each part is checked, wherever they are", () => {
    // Checking makes a message for each wrong one, which would fill the server's memory.
    const many = Array.from({ length: 375_001 }, () => ({}));
    expect(read({ items: many })).toEqual(tooMuch);
    expect(read({ items: [{ data: { pictures: many } }] })).toEqual(tooMuch);
    expect(read({ settings: Object.fromEntries(many.map((_, i) => [i, 0])) })).toEqual(tooMuch);
  });

  it("isn't confused with one that's only wrong", () => {
    expect(read({ items: [{}] })).toEqual({
      problem: "not-a-bundle",
      message: "study.json isn't as a bundle should be.",
    });
  });

  it("is refused if its checksums name a file twice, since each line means reading it again", () => {
    const text = (value: string) => new TextEncoder().encode(value);
    const study = text(
      JSON.stringify({
        format: BUNDLE_FORMAT,
        formatVersion: BUNDLE_FORMAT_VERSION,
        title: "T",
        slug: "t",
        version: 1,
        contentHash: "x",
        seed: "x",
        frozenAt: null,
        bundledAt: "2026-01-01",
        launches: [],
        settings: {},
        pages: {},
        items: [],
        media: [],
        missingMedia: [],
      }),
    );
    const line = `${createHash("sha256").update(study).digest("hex")}  study.json\n`;
    const files = (checksums: string) =>
      new Map([
        ["study.json", study],
        ["checksums.txt", text(checksums)],
      ]);
    expect(readBundle(files(line + line))).toEqual({
      problem: "not-a-bundle",
      message: "The bundle lists study.json twice.",
    });
    // Once is fine, and it goes on to what's in it.
    expect(readBundle(files(line))).toMatchObject({
      message: expect.stringContaining("settings aren't ones"),
    });
  });
});
