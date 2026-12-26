import { type BundleParts, holdsTooMuch } from "@truman3/drafts";
import type { Storage } from "@truman3/storage";
import { MAX_ZIP_BYTES, type ZipFile, zipLength, zipPieces } from "../zip.ts";
import { MAX_TEXT_BYTES } from "./sheets.ts";

const TOO_BIG_FOR_A_ZIP =
  "This study's pictures and videos are more than 4 GB, too much for one zip file.";
const TOO_MUCH_IN_IT = "This study has too much in it for a bundle.";

/**
 * A replication bundle as a zip, made as it's sent, since a study's videos can be larger than the
 * server's memory (ADR 136). Or why it can't be one: it's more than a zip can hold, or more than
 * whoever loads it could.
 */
export function bundleZip(storage: Pick<Storage, "get">, { bundle, files }: BundleParts) {
  const text = [...files.values()].reduce((sum, { length }) => sum + length, 0);
  if (text > MAX_TEXT_BYTES || holdsTooMuch(bundle)) {
    return { error: TOO_MUCH_IN_IT };
  }
  const length = zipLength([
    ...[...files].map(([name, contents]) => ({ name, bytes: contents.length })),
    ...bundle.media.map(({ key, bytes }) => ({ name: key, bytes })),
  ]);
  if (length > MAX_ZIP_BYTES) {
    return { error: TOO_BIG_FOR_A_ZIP };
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
