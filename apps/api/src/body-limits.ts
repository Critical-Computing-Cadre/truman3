import { MAX_ATTACHMENTS, type Refusal } from "@truman3/core";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_IMAGE_BYTES } from "./actions/images.ts";
import { MAX_CAPTIONS_BYTES } from "./actions/videos.ts";
import { researcherFromRequest } from "./admin/session.ts";
import { MAX_SHEETS_ZIP_BYTES } from "./admin/sheets.ts";
import type { ParticipantRouteDependencies } from "./participants/routes.ts";
import { participantFromRequest, realClock } from "./participants/session.ts";

/**
 * How much of a request the API takes in (ADR 135). A route's body is read into memory before the
 * route itself runs, so without this, anyone could fill the server's memory without signing in.
 */

const MB = 1024 * 1024;

/** The most a request can be, apart from the uploads below. Most are far smaller. */
export const MAX_JSON_BYTES = 2 * MB;

/** Room for what comes with an upload's files, such as a post's words. */
const OTHER_FIELDS = MB;

const PHOTO_TOO_BIG = `That's too big. A photo can be up to ${MAX_IMAGE_BYTES / MB} MB.`;
const ZIP_TOO_BIG = `That's more than ${MAX_SHEETS_ZIP_BYTES / MB} MB.`;

/** The uploads with limits of their own, and who has to be signed in before any of one is read. */
const UPLOADS: {
  path: RegExp;
  from: "participant" | "researcher";
  maxBytes: number;
  tooBig: string;
}[] = [
  {
    path: /^\/(api\/)?posts$/,
    from: "participant",
    maxBytes: MAX_ATTACHMENTS * MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    path: /^\/(api\/)?stories$/,
    from: "participant",
    maxBytes: MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    // A picture and a banner.
    path: /^\/(api\/)?me\/profile$/,
    from: "participant",
    maxBytes: 2 * MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    path: /^\/(api\/)?admin\/drafts\/[^/]+\/images$/,
    from: "researcher",
    maxBytes: MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    path: /^\/(api\/)?admin\/drafts\/[^/]+\/captions$/,
    from: "researcher",
    maxBytes: MAX_CAPTIONS_BYTES,
    tooBig: `Those captions can't be used. Captions can be up to ${MAX_CAPTIONS_BYTES / MB} MB.`,
  },
  {
    path: /^\/(api\/)?admin\/drafts\/[^/]+\/sheets$/,
    from: "researcher",
    maxBytes: MAX_SHEETS_ZIP_BYTES,
    tooBig: ZIP_TOO_BIG,
  },
  {
    path: /^\/(api\/)?admin\/bundles$/,
    from: "researcher",
    maxBytes: MAX_SHEETS_ZIP_BYTES,
    tooBig: ZIP_TOO_BIG,
  },
];

/** Goes to storage as it arrives, and its route checks who's asking and its size (ADR 94). */
const VIDEO = /^\/(api\/)?admin\/drafts\/[^/]+\/videos$/;

/** Refuses in a form of its own, which whoever calls it reads (ADR 110). */
const COMMONS = /^\/(api\/)?commons\//;

const upTo = (maxSize: number, error: string) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error }, 413) });

export function limitBodies({
  db,
  clock = realClock,
}: ParticipantRouteDependencies): MiddlewareHandler {
  const message = `That's too big. This can take up to ${MAX_JSON_BYTES / MB} MB.`;
  const usual = upTo(MAX_JSON_BYTES, message);
  const commons = bodyLimit({
    maxSize: MAX_JSON_BYTES,
    onError: (c) => c.json({ error: "invalid", message } satisfies Refusal, 413),
  });
  const uploads = UPLOADS.map((upload) => ({
    ...upload,
    limit: upTo(upload.maxBytes + OTHER_FIELDS, upload.tooBig),
  }));
  const signedIn = (c: Context, from: "participant" | "researcher") =>
    from === "participant" ? participantFromRequest(c, db, clock()) : researcherFromRequest(c, db);

  return async (c, next) => {
    const { method, path } = c.req;
    if (method === "GET" || method === "HEAD" || (method === "POST" && VIDEO.test(path))) {
      return next();
    }
    const upload = method === "POST" ? uploads.find((each) => each.path.test(path)) : undefined;
    if (!upload) {
      return COMMONS.test(path) ? commons(c, next) : usual(c, next);
    }
    if (!(await signedIn(c, upload.from))) {
      return c.json({ error: "Please sign in." }, 401);
    }
    return upload.limit(c, next);
  };
}
