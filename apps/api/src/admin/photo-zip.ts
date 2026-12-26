import type { Storage } from "@truman3/storage";
import type { ParticipantPhoto } from "@truman3/study-export";
import { streamOf, type ZipFile, zipPieces } from "../zip.ts";

const MANIFEST_HEADER = "file,participant_id,kind,content_id\n";

async function* filesOf(
  storage: Pick<Storage, "get">,
  photos: readonly ParticipantPhoto[],
): AsyncGenerator<ZipFile> {
  let manifest = MANIFEST_HEADER;
  for (const photo of photos) {
    const contents = await storage.get(photo.key);
    if (contents) {
      yield { name: photo.key, contents };
      manifest += `${photo.key},${photo.participantId},${photo.kind},${photo.contentId}\n`;
    }
  }
  yield { name: "photos.csv", contents: new TextEncoder().encode(manifest) };
}

/**
 * A zip of these photos, made as it's sent. It ends with photos.csv, which ties each one to the
 * data, and leaves out any file that's gone. See ADR 16.
 */
export const zipPhotos = (storage: Pick<Storage, "get">, photos: readonly ParticipantPhoto[]) =>
  zipPieces(filesOf(storage, photos));

/** The same, as what a response can send. */
export const photoZipStream = (
  storage: Pick<Storage, "get">,
  photos: readonly ParticipantPhoto[],
) => streamOf(zipPhotos(storage, photos));
