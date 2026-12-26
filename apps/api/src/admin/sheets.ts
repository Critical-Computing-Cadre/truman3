import path from "node:path";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { roleOnStudy } from "@truman3/accounts";
import type { StudyIssue } from "@truman3/core";
import { addSheets, checkSheets, type DraftItem, loadDraft, type Sheets } from "@truman3/drafts";
import {
  blankSheets,
  MEDIA_FOLDERS,
  readStudyTables,
  type StudyFiles,
  sheetAbout,
  sheetPlatform,
  sheetsFor,
  UPLOAD_SHEETS,
  type UploadSheet,
} from "@truman3/study-files";
import { strToU8, unzipSync, zipSync } from "fflate";
import { MAX_IMAGE_BYTES, storeStudyImageBytes } from "../actions/images.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { BUSY, createRoom, TRY_LATER } from "../room.ts";
import { researcherFromRequest } from "./session.ts";

/** The most an upload can be, zipped and unzipped, so one can't fill the server's memory. */
export const MAX_SHEETS_ZIP_BYTES = 200 * 1024 * 1024;
/** Far more than any study has. Each takes some memory, even an empty one. */
const MAX_ZIP_FILES = 20_000;
/**
 * The most of it that can be text: a bundle's study.json, and the sheets. A study's is well under
 * 1 MB. Pictures are only passed on, but text takes many times its size once it's read.
 */
export const MAX_TEXT_BYTES = 10 * 1024 * 1024;
const TEXT_TAKES = 20;
const TEXT = /\.(csv|json|md|txt|ya?ml)$/i;
/** The most lines one sheet can have, blank ones too, since each takes time to read. */
const MAX_LINES = 20_000;
const TOO_MUCH_TEXT = `That's more than ${MAX_TEXT_BYTES / 1024 / 1024} MB of text.`;

/**
 * Room for what's unzipped and still being worked on: one of the largest, or several smaller. A
 * small upload can unzip to a great deal, so counting uploads isn't enough (ADR 136).
 */
export const unzipping = createRoom({ total: MAX_SHEETS_ZIP_BYTES, each: MAX_SHEETS_ZIP_BYTES });

/** Takes room to read this much, of which some is text. Null if there isn't any now. */
const roomToRead = (bytes: number, text: number) =>
  unzipping.take("zips", Math.min(MAX_SHEETS_ZIP_BYTES, bytes + text * TEXT_TAKES));

/** What a sheet that's too long is refused with, or null if none is. */
function tooLong(files: ReadonlyMap<string, Uint8Array>) {
  for (const sheet of UPLOAD_SHEETS) {
    const bytes = files.get(sheet) ?? new Uint8Array();
    let lines = 0;
    for (let at = 0; at < bytes.length; at++) {
      // Windows ends each line with both.
      const ends = bytes[at] === 0x0a || (bytes[at] === 0x0d && bytes[at + 1] !== 0x0a);
      lines += ends ? 1 : 0;
    }
    if (lines > MAX_LINES) {
      return `${sheet} is longer than ${MAX_LINES.toLocaleString("en")} lines.`;
    }
  }
  return null;
}

const errorSchema = z.object({ error: z.string() });
const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: errorSchema } },
});
const issueSchema = z.object({
  severity: z.enum(["error", "warning"]),
  message: z.string(),
  file: z.string().optional(),
  row: z.number().optional(),
});
const draftParams = z.object({ draftId: z.uuid() });
const commonErrors = {
  401: errorResponse("Not signed in"),
  403: errorResponse("This researcher can only view"),
  404: errorResponse("No such draft on this researcher's teams"),
};

const downloadRoute = createRoute({
  method: "get",
  path: "/admin/drafts/{draftId}/sheets",
  summary: "Download sheets to fill in for this draft's kind of platform, as a zip file",
  request: { params: draftParams },
  responses: {
    200: {
      description:
        "A zip file with a sheet for people, posts, and comments, and how to fill them in",
      content: {
        "application/zip": { schema: z.any().openapi({ type: "string", format: "binary" }) },
      },
    },
    ...commonErrors,
  },
});

const uploadRoute = createRoute({
  method: "post",
  path: "/admin/drafts/{draftId}/sheets",
  summary:
    "Add what a zip of sheets and pictures, or one sheet on its own, describes to this draft",
  request: {
    params: draftParams,
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z.object({
            file: z.instanceof(File).openapi({ type: "string", format: "binary" }),
            /**
             * For one CSV on its own, rather than a zip: which sheet it is, such as
             * site-pages/marketplace.csv. It can't bring pictures.
             */
            sheet: z.string().optional(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Added, as one change that can be undone",
      content: {
        "application/json": {
          schema: z.object({
            /** How many of each kind of item, by kind, such as `post`. */
            added: z.record(z.string(), z.number()),
            warnings: z.array(issueSchema),
          }),
        },
      },
    },
    400: {
      description: "Nothing was added, because of these problems",
      content: {
        "application/json": {
          schema: z.object({ error: z.string(), issues: z.array(issueSchema) }),
        },
      },
    },
    409: errorResponse("The draft is already saved as a version"),
    503: errorResponse("Too many large files are being unzipped at once"),
    ...commonErrors,
  },
});

/** The note that comes with the sheets, listing the ones this study has. */
function howTo(sheets: readonly UploadSheet[]) {
  return `How to fill these in

Each sheet is a CSV file. Open it in a spreadsheet, such as Excel or Google Sheets, and replace the
example rows with your own. Save each one as CSV with the same name. A sheet you don't need can be
left out of the zip.

${sheets.map((sheet) => `- ${sheet}: ${sheetAbout(sheet)}`).join("\n")}

Times are hours:minutes from when a participant joins. -2:00 is two hours before, so it's already
there when they arrive. 0:30 appears half an hour after they join. "after" is how long after a
participant does something.

Pictures go in this zip too: people's pictures in ${MEDIA_FOLDERS.actors}/, posts' and stories' in
${MEDIA_FOLDERS.posts}/, communities' in ${MEDIA_FOLDERS.spaces}/, and preview page items' in
${MEDIA_FOLDERS.sitePages}/. A sheet names them by file
name, like lake.jpg. A post can have several, separated by |.

To add them, zip the sheets and pictures together, and upload the zip with "Add from sheets" on
the draft's page. An upload adds to what's there, so use usernames, keys, and ids the draft doesn't
have yet. A column left out, or left empty, uses the study's default.
`;
}

/**
 * The files in an uploaded zip, by their path in it. If everything is inside one folder, as when
 * someone zips the folder itself, that folder is left off. Files a Mac adds are ignored.
 *
 * Call `release` when they're done with, so there's room for the next.
 */
export function zipFiles(
  bytes: Uint8Array,
): { files: Map<string, Uint8Array>; release: () => void } | { error: string; busy?: true } {
  let total = 0;
  let text = 0;
  let count = 0;
  const unopenable = { error: "That isn't a zip file that can be opened." };
  try {
    // Once through its list of files, unzipping none, to see how much they'd take.
    unzipSync(bytes, {
      filter: (file) => {
        // A zip says two sizes for each, and either can be made up. A file stored as it is comes
        // out at its size in the zip, whatever it says it'll be, so the larger is what it can take.
        const most = Math.max(file.size, file.originalSize);
        total += most;
        text += TEXT.test(file.name) ? most : 0;
        count += 1;
        return false;
      },
    });
  } catch {
    return unopenable;
  }
  if (count > MAX_ZIP_FILES) {
    return { error: `That's more than ${MAX_ZIP_FILES.toLocaleString("en")} files.` };
  }
  if (total > MAX_SHEETS_ZIP_BYTES) {
    return { error: `That's more than ${MAX_SHEETS_ZIP_BYTES / 1024 / 1024} MB unzipped.` };
  }
  if (text > MAX_TEXT_BYTES) {
    return { error: TOO_MUCH_TEXT };
  }
  const release = roomToRead(total, text);
  if (!release) {
    return { error: BUSY, busy: true };
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (file) =>
        !file.name.endsWith("/") &&
        !file.name.split("/").some((part) => part === "__MACOSX" || part.startsWith("._")),
    });
  } catch {
    release();
    return unopenable;
  }
  const names = Object.keys(entries).filter((name) => path.posix.basename(name) !== ".DS_Store");
  const [first] = names;
  const top = first?.includes("/") ? `${first.split("/")[0]}/` : null;
  const prefix = top && names.every((name) => name.startsWith(top)) ? top : "";
  return {
    files: new Map(
      names.map((name) => [name.slice(prefix.length), entries[name] as Uint8Array] as const),
    ),
    release,
  };
}

const asStudyFiles = (files: ReadonlyMap<string, Uint8Array>): StudyFiles => {
  const decoder = new TextDecoder();
  return {
    read: (file) => {
      const bytes = files.get(file);
      return bytes ? decoder.decode(bytes) : null;
    },
    has: (file) => files.has(file),
    list: (prefix) =>
      [...files.keys()].filter((file) => file.startsWith(prefix) && !file.endsWith("/")).sort(),
  };
};

/** The pictures these sheets name, by their path in the zip. */
function picturesIn({ actors, posts, spaces, stories, previewItems }: Sheets) {
  const pictures = new Set<string>();
  for (const item of previewItems) {
    if (item.picture) {
      pictures.add(path.posix.join(MEDIA_FOLDERS.sitePages, item.picture));
    }
  }
  for (const space of spaces) {
    for (const name of [space.picture, space.banner]) {
      if (name) {
        pictures.add(path.posix.join(MEDIA_FOLDERS.spaces, name));
      }
    }
  }
  for (const story of stories) {
    pictures.add(path.posix.join(MEDIA_FOLDERS.posts, story.picture));
  }
  for (const actor of actors) {
    for (const name of [actor.picture, actor.banner]) {
      if (name) {
        pictures.add(path.posix.join(MEDIA_FOLDERS.actors, name));
      }
    }
  }
  for (const post of posts) {
    for (const name of post.pictures) {
      pictures.add(path.posix.join(MEDIA_FOLDERS.posts, name));
    }
  }
  return pictures;
}

export function createSheetRoutes({ db, storage }: ParticipantRouteDependencies) {
  const app = new OpenAPIHono();
  const pleaseSignIn = { error: "Please sign in." };
  const notAvailable = { error: "That isn't available." };

  const access = async (c: Parameters<typeof researcherFromRequest>[0], draftId: string) => {
    const researcher = await researcherFromRequest(c, db);
    if (!researcher) {
      return { failure: [pleaseSignIn, 401] as const };
    }
    const loaded = await loadDraft(db, draftId);
    const role = loaded ? await roleOnStudy(db, researcher.id, loaded.draft.studyId) : null;
    if (!loaded || !role) {
      return { failure: [notAvailable, 404] as const };
    }
    return { researcher, loaded, canEdit: role !== "viewer" };
  };

  app.openapi(downloadRoute, async (c) => {
    const { draftId } = c.req.valid("param");
    const found = await access(c, draftId);
    if ("failure" in found) {
      const [body, status] = found.failure;
      return c.json(body, status);
    }
    const { settings } = found.loaded;
    const platform = sheetPlatform(settings);
    const files: Record<string, Uint8Array> = {
      "how to fill these in.txt": strToU8(howTo(sheetsFor(platform))),
    };
    for (const [sheet, text] of blankSheets(platform)) {
      files[sheet] = strToU8(text);
    }
    files[`${MEDIA_FOLDERS.actors}/`] = new Uint8Array(0);
    files[`${MEDIA_FOLDERS.posts}/`] = new Uint8Array(0);
    if (platform.features.spaces) {
      files[`${MEDIA_FOLDERS.spaces}/`] = new Uint8Array(0);
    }
    if (platform.sitePages) {
      files[`${MEDIA_FOLDERS.sitePages}/`] = new Uint8Array(0);
    }
    const zipped = zipSync(files);
    return c.body(zipped.slice().buffer, 200, {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="${settings.slug}-sheets.zip"`,
    });
  });

  app.openapi(uploadRoute, async (c) => {
    const { draftId } = c.req.valid("param");
    const found = await access(c, draftId);
    if ("failure" in found) {
      const [body, status] = found.failure;
      return c.json(body, status);
    }
    if (!found.canEdit) {
      return c.json({ error: "You can only view this study." }, 403);
    }
    const { loaded, researcher } = found;
    if (loaded.draft.closedAt !== null) {
      return c.json({ error: "This draft has already been saved as a version." }, 409);
    }

    const problems = (error: string, issues: StudyIssue[] = []) =>
      c.json({ error, issues: issues.map(issueFields) }, 400);

    const { file: upload, sheet } = c.req.valid("form");
    if (upload.size > MAX_SHEETS_ZIP_BYTES) {
      return problems(`That's more than ${MAX_SHEETS_ZIP_BYTES / 1024 / 1024} MB.`);
    }
    let files: Map<string, Uint8Array>;
    let release: () => void;
    if (sheet !== undefined) {
      // One sheet on its own, as a preview page's items are uploaded from its page in the builder.
      if (!(UPLOAD_SHEETS as readonly string[]).includes(sheet)) {
        return problems(`"${sheet}" isn't a sheet that can be uploaded.`);
      }
      if (upload.size > MAX_TEXT_BYTES) {
        return problems(TOO_MUCH_TEXT);
      }
      const room = roomToRead(upload.size, upload.size);
      if (!room) {
        return c.json({ error: BUSY }, 503, TRY_LATER);
      }
      release = room;
      files = new Map([[sheet, new Uint8Array(await upload.arrayBuffer())]]);
    } else {
      const unzipped = zipFiles(new Uint8Array(await upload.arrayBuffer()));
      if ("error" in unzipped) {
        return unzipped.busy
          ? c.json({ error: unzipped.error }, 503, TRY_LATER)
          : problems(unzipped.error);
      }
      ({ files, release } = unzipped);
    }
    try {
      if (!UPLOAD_SHEETS.some((sheet) => files.has(sheet))) {
        return problems(`There's no ${UPLOAD_SHEETS.join(", ")} in that zip.`);
      }
      const long = tooLong(files);
      if (long) {
        return problems(long);
      }

      // Pictures come in the zip, even if the study's other media is hosted somewhere else.
      const settings = { ...loaded.settings, media: {} };
      const read = readStudyTables(asStudyFiles(files), settings, UPLOAD_SHEETS);
      const { pages: _pages, ...sheets } = read.tables;
      const issues = read.issues.some(({ severity }) => severity === "error")
        ? read.issues
        : [
            ...read.issues,
            ...checkSheets(loaded.settings, loaded.pages, loaded.items as DraftItem[], sheets),
          ];
      if (issues.some(({ severity }) => severity === "error")) {
        return problems("Nothing was added. Fix these and upload it again.", issues);
      }

      const mediaKeys = new Map<string, string>();
      const unusable: StudyIssue[] = [];
      for (const picture of picturesIn(sheets)) {
        const key = await storeStudyImageBytes(storage, files.get(picture) as Uint8Array);
        if (key) {
          mediaKeys.set(picture, key);
        } else {
          unusable.push({
            severity: "error",
            message: `"${picture}" can't be used. Use a JPEG, PNG, GIF, or WebP under ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
          });
        }
      }
      if (unusable.length > 0) {
        return problems("Nothing was added. Fix these and upload it again.", unusable);
      }

      const result = await addSheets(db, draftId, researcher.id, sheets, mediaKeys);
      if ("problem" in result) {
        return c.json({ error: result.message }, 409);
      }
      if ("issues" in result) {
        return problems("Nothing was added. Fix these and upload it again.", result.issues);
      }
      return c.json(
        {
          added: result.added as Record<string, number>,
          warnings: [...read.issues, ...result.warnings].map(issueFields),
        },
        200,
      );
    } finally {
      release();
    }
  });

  return app;
}

const issueFields = ({ severity, message, file, row }: StudyIssue) => ({
  severity,
  message,
  ...(file ? { file } : {}),
  ...(row ? { row } : {}),
});
