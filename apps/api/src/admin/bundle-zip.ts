import type { BundleParts } from "@truman3/drafts";
import type { Storage } from "@truman3/storage";
import { MAX_ZIP_BYTES, type ZipFile, zipLength, zipPieces } from "../zip.ts";

export const TOO_BIG_FOR_A_ZIP =
  "This study's pictures and videos are more than 4 GB, too much for one zip file.";

/**
 * A replication bundle as a zip, made as it's sent, since a study's videos can be larger than the
 * server's memory (ADR 136). Null if it's more than a zip can hold.
 */
export function bundleZip(storage: Pick<Storage, "get">, { bundle, files }: BundleParts) {
  const length = zipLength([
    ...[...files].map(([name, contents]) => ({ name, bytes: contents.length })),
    ...bundle.media.map(({ key, bytes }) => ({ name: key, bytes })),
  ]);
  if (length > MAX_ZIP_BYTES) {
    return null;
  }
  async function* parts(): AsyncGenerator<ZipFile> {
    for (const [name, contents] of files) {
      yield { name, contents };
    }
    for (const { key } of bundle.media) {
      const contents = await storage.get(key);
      if (!contents) {
        throw new Error("A picture went missing while a bundle was being made.");
      }
      yield { name: key, contents };
    }
  }
  return { length, pieces: () => zipPieces(parts()) };
}
