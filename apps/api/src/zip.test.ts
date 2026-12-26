import type { Storage } from "@truman3/storage";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readFromZip, streamOf, zipLength, zipPieces } from "./zip.ts";

const files = [
  { name: "study.json", contents: strToU8('{"title":"Lakes"}') },
  { name: "media/lake.jpg", contents: new Uint8Array(300_000).fill(7) },
  { name: "empty.txt", contents: new Uint8Array() },
  { name: "names/été 🎨.txt", contents: strToU8("x") },
];
const collect = async (pieces: AsyncIterable<Uint8Array>) => {
  const all: Uint8Array[] = [];
  for await (const piece of pieces) {
    all.push(piece);
  }
  return new Uint8Array(Buffer.concat(all));
};

describe("a zip made as it's sent", () => {
  it("holds the files, and is as long as was worked out before it was made", async () => {
    const zip = await collect(zipPieces(files));
    expect(unzipSync(zip)).toEqual(
      Object.fromEntries(files.map(({ name, contents }) => [name, contents])),
    );
    expect(zipLength(files.map(({ name, contents }) => ({ name, bytes: contents.length })))).toBe(
      zip.length,
    );
  });

  it("reads each file when it gets to it, and stops if nobody's reading any more", async () => {
    const opened: string[] = [];
    const closed: string[] = [];
    async function* slowly() {
      for (const name of ["a", "b", "c"]) {
        opened.push(name);
        const contents = new ReadableStream<Uint8Array>({
          pull: (controller) => controller.enqueue(new Uint8Array(1000)),
          cancel: () => void closed.push(name),
        });
        yield { name, contents };
      }
    }
    const reader = streamOf(zipPieces(slowly())).getReader();
    await reader.read();
    await reader.read();
    expect(opened).toEqual(["a"]);
    await reader.cancel();
    expect(closed).toEqual(["a"]);
  });
});

describe("reading a few files out of a zip in storage", () => {
  /** Storage with one file in it, counting how much of that is read. */
  function holding(zip: Uint8Array) {
    let read = 0;
    const storage: Pick<Storage, "size" | "getRange"> = {
      size: async (key) => (key === "a.zip" ? zip.length : null),
      getRange: async (_key, offset, length) => {
        const part = zip.slice(offset, offset + length);
        read += part.length;
        return part;
      },
    };
    return { storage, read: () => read };
  }

  it("reads only those, from a zip made either way", async () => {
    const asMade = zipSync({
      "media/lake.jpg": [new Uint8Array(300_000).fill(7), { level: 0 }],
      "study.json": strToU8('{"title":"Lakes"}'),
    });
    for (const zip of [asMade, await collect(zipPieces(files))]) {
      const { storage, read } = holding(zip);
      const found = await readFromZip(storage, "a.zip", ["study.json", "nothing.txt"]);
      expect([...(found ?? [])].map(([name, bytes]) => [name, strFromU8(bytes)])).toEqual([
        ["study.json", '{"title":"Lakes"}'],
      ]);
      // A zip's list of its files is at its end, and how long that is has to be looked for.
      expect(read()).toBeLessThan(70_000);
    }
  });

  it("says when there's no such file, or it isn't a zip", async () => {
    const { storage } = holding(new Uint8Array(100));
    expect(await readFromZip(storage, "gone.zip", ["study.json"])).toBeNull();
    expect(await readFromZip(storage, "a.zip", ["study.json"])).toBeNull();
  });
});
