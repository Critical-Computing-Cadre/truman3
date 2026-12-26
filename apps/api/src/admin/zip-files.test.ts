import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { unzipping, zipFiles } from "./sheets.ts";

const MB = 1024 * 1024;

/** Where each file's entry starts in a zip's list of what's in it. */
function entriesOf(zip: Uint8Array) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const found: number[] = [];
  for (let at = 0; at < zip.length - 4; at++) {
    if (view.getUint32(at, true) === 0x02014b50) {
      found.push(at);
    }
  }
  return { view, found };
}

describe("unzipping what a researcher uploads", () => {
  it("gives the files, without the folder they were all in", () => {
    const zip = zipSync({
      "study/posts.csv": strToU8("a,b"),
      "study/media/lake.jpg": strToU8("x"),
    });
    const result = zipFiles(zip);
    expect("files" in result && [...result.files.keys()]).toEqual(["posts.csv", "media/lake.jpg"]);
    "files" in result && result.release();
  });

  it("refuses one that lists the same data as many files, and says each is empty", () => {
    // Forty names for one 10 MB file: 10 MB to send, and 400 MB to unzip. Nothing holds a stored
    // file to the size it says it'll be.
    const [real, ...copies] = Array.from(
      { length: 40 },
      (_, i) => `${String(i).padStart(2, "0")}.csv`,
    );
    const zip = zipSync({
      [real as string]: [new Uint8Array(10 * MB), { level: 0 }],
      ...Object.fromEntries(copies.map((name) => [name, new Uint8Array()])),
    });
    const { view, found } = entriesOf(zip);
    const [first, ...rest] = found as [number, ...number[]];
    view.setUint32(first + 24, 0, true);
    for (const entry of rest) {
      for (const field of [16, 20, 42]) {
        view.setUint32(entry + field, view.getUint32(first + field, true), true);
      }
      view.setUint16(entry + 10, view.getUint16(first + 10, true), true);
    }
    expect(zipFiles(zip)).toEqual({ error: "That's more than 200 MB unzipped." });
  });

  it("refuses one with more text than can be read safely, though it's small zipped", () => {
    // Read as JSON or a sheet, text takes many times its size.
    for (const name of ["study.json", "posts.csv", "folder/checksums.txt"]) {
      const zip = zipSync({ [name]: new Uint8Array(11 * MB).fill(0x20) });
      expect(zip.length).toBeLessThan(MB);
      expect(zipFiles(zip)).toEqual({ error: "That's more than 10 MB of text." });
    }
    // A picture that size is fine.
    const picture = zipFiles(zipSync({ "media/lake.png": new Uint8Array(11 * MB) }));
    expect("files" in picture).toBe(true);
    "files" in picture && picture.release();
  });

  it("counts what text takes to read, so two large ones aren't read at once", () => {
    const large = zipSync({ "study.json": new Uint8Array(9 * MB) });
    const first = zipFiles(large);
    expect("files" in first).toBe(true);
    expect(zipFiles(large)).toMatchObject({ busy: true });
    "files" in first && first.release();
    expect(unzipping.held()).toBe(0);
  });

  it("refuses one with far more files than a study has", () => {
    const zip = zipSync(
      Object.fromEntries(Array.from({ length: 20_001 }, (_, i) => [`${i}.csv`, new Uint8Array()])),
    );
    expect(zipFiles(zip)).toEqual({ error: "That's more than 20,000 files." });
  });

  it("refuses one that unzips to too much, by the size it says", () => {
    const zip = zipSync({ "a.csv": new Uint8Array(201 * MB) });
    expect(zip.length).toBeLessThan(MB);
    expect(zipFiles(zip)).toEqual({ error: "That's more than 200 MB unzipped." });
  });
});
