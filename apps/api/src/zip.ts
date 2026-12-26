import type { Storage } from "@truman3/storage";
import { inflateSync, Zip, ZipPassThrough } from "fflate";

/**
 * Zips too large to hold in memory (ADR 136). One is made a small piece at a time as it's sent, and
 * a few files are read out of one in storage without fetching the rest.
 */

export interface ZipFile {
  name: string;
  contents: Uint8Array | ReadableStream<Uint8Array>;
}

/** The most a zip of this kind can hold. Its sizes are kept in 32 bits. */
export const MAX_ZIP_BYTES = 4 * 1024 ** 3 - 1;

/** What goes around each file, and at the end, as `zipPieces` makes one. */
const BEFORE_EACH = 30;
const AFTER_EACH = 16;
const LISTING_EACH = 46;
const END = 22;

/**
 * A zip of these files, one small piece at a time, so it needs no more memory for a thousand than
 * for one. They're stored as they are, since pictures and videos don't compress.
 */
export async function* zipPieces(
  files: Iterable<ZipFile> | AsyncIterable<ZipFile>,
): AsyncGenerator<Uint8Array> {
  const ready: Uint8Array[] = [];
  const zip = new Zip((error, data) => {
    if (error) {
      throw error;
    }
    ready.push(data);
  });
  for await (const { name, contents } of files) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    if (contents instanceof Uint8Array) {
      entry.push(contents, true);
    } else {
      // Leaving this loop early, as when a download is stopped, closes the file it was reading.
      for await (const piece of contents) {
        entry.push(piece, false);
        yield* ready.splice(0);
      }
      entry.push(new Uint8Array(0), true);
    }
    yield* ready.splice(0);
  }
  zip.end();
  yield* ready.splice(0);
}

/** How long a zip of these files will be, which storage and browsers want to know beforehand. */
export function zipLength(files: Iterable<{ name: string; bytes: number }>) {
  let length = END;
  for (const { name, bytes } of files) {
    const named = new TextEncoder().encode(name).length;
    length += BEFORE_EACH + named + bytes + AFTER_EACH + LISTING_EACH + named;
  }
  return length;
}

/** Pieces as what a response can send. It stops making them if the browser goes away. */
export function streamOf(pieces: AsyncGenerator<Uint8Array>) {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await pieces.next();
      if (done) {
        controller.close();
      } else {
        controller.enqueue(value);
      }
    },
    async cancel() {
      await pieces.return(undefined);
    },
  });
}

/** The end of a zip says where its list of files is. A comment of up to 64 KB can come after it. */
const FIND_END_IN = END + 0xffff;
const END_MARK = 0x06054b50;
const LISTING_MARK = 0x02014b50;

/**
 * Some of the files in a zip in storage, by name, reading only those and its list of what's in it.
 * Null if there's no such zip. For zips this server made: it trusts the sizes they say.
 */
export async function readFromZip(
  storage: Pick<Storage, "size" | "getRange">,
  key: string,
  names: readonly string[],
): Promise<Map<string, Uint8Array> | null> {
  const size = await storage.size(key);
  if (size === null) {
    return null;
  }
  const viewOf = (bytes: Uint8Array) =>
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const tail = await storage.getRange(
    key,
    Math.max(0, size - FIND_END_IN),
    Math.min(size, FIND_END_IN),
  );
  const tailView = viewOf(tail);
  let end = tail.length - END;
  while (end >= 0 && tailView.getUint32(end, true) !== END_MARK) {
    end -= 1;
  }
  if (end < 0) {
    return null;
  }
  const listing = await storage.getRange(
    key,
    tailView.getUint32(end + 16, true),
    tailView.getUint32(end + 12, true),
  );

  const found = new Map<string, Uint8Array>();
  const view = viewOf(listing);
  let at = 0;
  while (at + LISTING_EACH <= listing.length && view.getUint32(at, true) === LISTING_MARK) {
    const compressed = view.getUint16(at + 10, true) === 8;
    const bytes = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(
      listing.subarray(at + LISTING_EACH, at + LISTING_EACH + nameLength),
    );
    if (names.includes(name)) {
      const start = view.getUint32(at + 42, true);
      // What comes before the file has a name and extras of its own, which can be longer.
      const before = viewOf(await storage.getRange(key, start, BEFORE_EACH));
      const contents = await storage.getRange(
        key,
        start + BEFORE_EACH + before.getUint16(26, true) + before.getUint16(28, true),
        bytes,
      );
      found.set(name, compressed ? inflateSync(contents) : contents);
    }
    at += LISTING_EACH + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return found;
}
