import { MAX_ATTACHMENTS, type Refusal } from "@truman3/core";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_IMAGE_BYTES } from "./actions/images.ts";
import { MAX_CAPTIONS_BYTES } from "./actions/videos.ts";
import { researcherFromRequest } from "./admin/session.ts";
import { MAX_SHEETS_ZIP_BYTES } from "./admin/sheets.ts";
import type { ParticipantRouteDependencies } from "./participants/routes.ts";
import { participantFromRequest, realClock } from "./participants/session.ts";
import { BUSY, createRoom, type Room, TRY_LATER } from "./room.ts";

/**
 * How much of a request the API takes in (ADR 135). A route's body is read into memory before the
 * route itself runs, so without this, anyone could fill the server's memory without signing in.
 */

const MB = 1024 * 1024;

/** The most a request can be, apart from the uploads below. Most are far smaller. */
export const MAX_JSON_BYTES = 2 * MB;

/** Room for what comes with an upload's files, such as a post's words. */
const OTHER_FIELDS = MB;

/**
 * How much the server holds of everyone's requests at once (ADR 136). An upload takes up to five
 * times its size in memory while it's read and checked, and the server has 2 GB.
 *
 * Participants' uploads, researchers' pictures, and researchers' zips each have room of their own.
 * So a lab sending a large zip never keeps participants from posting, or other labs from adding
 * pictures. One zip can take all the room there is for them. No one person can take all the rest.
 */
const PARTICIPANTS_AT_ONCE = 120 * MB;
const PICTURES_AT_ONCE = 44 * MB;
const ZIPS_AT_ONCE = MAX_SHEETS_ZIP_BYTES + OTHER_FIELDS;

/** A request this small isn't counted, so signing in and posting words always get through. */
export const BIG_REQUEST_BYTES = 100 * 1024;
/** The rest are counted by address, since they're read before anyone's asked to sign in. */
const REQUESTS_AT_ONCE = { total: 32 * MB, each: 4 * MAX_JSON_BYTES };

const PHOTO_TOO_BIG = `That's too big. A photo can be up to ${MAX_IMAGE_BYTES / MB} MB.`;
const ZIP_TOO_BIG = `That's more than ${MAX_SHEETS_ZIP_BYTES / MB} MB.`;

/** The uploads with limits of their own, and who has to be signed in before any of one is read. */
const UPLOADS: {
  path: RegExp;
  from: "participant" | "researcher";
  /** Whose room it takes. */
  room: "participants" | "pictures" | "zips";
  maxBytes: number;
  tooBig: string;
}[] = [
  {
    path: /^\/(api\/)?posts$/,
    from: "participant",
    room: "participants",
    maxBytes: MAX_ATTACHMENTS * MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    path: /^\/(api\/)?stories$/,
    from: "participant",
    room: "participants",
    maxBytes: MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    // A picture and a banner.
    path: /^\/(api\/)?me\/profile$/,
    from: "participant",
    room: "participants",
    maxBytes: 2 * MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    path: /^\/(api\/)?admin\/drafts\/[^/]+\/images$/,
    from: "researcher",
    room: "pictures",
    maxBytes: MAX_IMAGE_BYTES,
    tooBig: PHOTO_TOO_BIG,
  },
  {
    path: /^\/(api\/)?admin\/drafts\/[^/]+\/captions$/,
    from: "researcher",
    room: "pictures",
    maxBytes: MAX_CAPTIONS_BYTES,
    tooBig: `Those captions can't be used. Captions can be up to ${MAX_CAPTIONS_BYTES / MB} MB.`,
  },
  {
    path: /^\/(api\/)?admin\/drafts\/[^/]+\/sheets$/,
    from: "researcher",
    room: "zips",
    maxBytes: MAX_SHEETS_ZIP_BYTES,
    tooBig: ZIP_TOO_BIG,
  },
  {
    path: /^\/(api\/)?admin\/bundles$/,
    from: "researcher",
    room: "zips",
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

/** How big a request says it is, or the most it could be if it doesn't say. */
function sizeOf(c: Context, most: number) {
  if (c.req.header("transfer-encoding")) {
    return most;
  }
  // With neither header, there's nothing in it.
  return Number(c.req.header("content-length") ?? 0);
}

export function limitBodies({
  db,
  getClientIp,
  clock = realClock,
}: ParticipantRouteDependencies): MiddlewareHandler {
  const rooms = {
    participants: createRoom({
      total: PARTICIPANTS_AT_ONCE,
      each: MAX_ATTACHMENTS * MAX_IMAGE_BYTES + OTHER_FIELDS,
    }),
    pictures: createRoom({ total: PICTURES_AT_ONCE, each: 3 * (MAX_IMAGE_BYTES + OTHER_FIELDS) }),
    zips: createRoom({ total: ZIPS_AT_ONCE, each: ZIPS_AT_ONCE }),
    anyone: createRoom(REQUESTS_AT_ONCE),
  };
  /** Goes on if there's room for this much, which is given back once it's been answered. */
  const within = async (room: Room, who: string, bytes: number, c: Context, go: () => unknown) => {
    const release = room.take(who, bytes);
    if (!release) {
      return COMMONS.test(c.req.path)
        ? c.json({ error: "too-many-calls", message: BUSY } satisfies Refusal, 429, TRY_LATER)
        : c.json({ error: BUSY }, 503, TRY_LATER);
    }
    try {
      return (await go()) as Response | undefined;
    } finally {
      release();
    }
  };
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
  const signedIn = async (c: Context, from: "participant" | "researcher") =>
    from === "participant"
      ? (await participantFromRequest(c, db, clock()))?.actorId
      : (await researcherFromRequest(c, db))?.id;

  return async (c, next) => {
    const { method, path } = c.req;
    if (method === "GET" || method === "HEAD" || (method === "POST" && VIDEO.test(path))) {
      return next();
    }
    const upload = method === "POST" ? uploads.find((each) => each.path.test(path)) : undefined;
    if (!upload) {
      const limit = COMMONS.test(path) ? commons : usual;
      const size = sizeOf(c, MAX_JSON_BYTES);
      // One that's too big is refused by its size, without being read.
      return size <= BIG_REQUEST_BYTES || size > MAX_JSON_BYTES
        ? limit(c, next)
        : within(rooms.anyone, getClientIp(c) ?? "unknown", size, c, () => limit(c, next));
    }
    const who = await signedIn(c, upload.from);
    if (!who) {
      return c.json({ error: "Please sign in." }, 401);
    }
    const most = upload.maxBytes + OTHER_FIELDS;
    const size = sizeOf(c, most);
    return size <= BIG_REQUEST_BYTES || size > most
      ? upload.limit(c, next)
      : within(rooms[upload.room], who, size, c, () => upload.limit(c, next));
  };
}
