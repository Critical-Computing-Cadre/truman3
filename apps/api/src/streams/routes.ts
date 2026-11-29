import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  type Attachment,
  featuresFor,
  feedAttachmentSchema,
  layoutFor,
  type Stream,
  streamAt,
  viewersAt,
} from "@truman3/core";
import { type Database, recordEvent, schema } from "@truman3/db";
import { and, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { actionMetaSchema } from "../actions/request.ts";
import { catchUp, noticeStream, onParticipantAct } from "../director/director.ts";
import { feedAttachment, mediaUrl, pictureUrlOf } from "../feed/build.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { type PersonContext, personFromRequest, realClock } from "../participants/session.ts";
import {
  chatAskSchema,
  chatLineSchema,
  chatSchema,
  chatSendSchema,
  loadChat,
  sendChat,
} from "./chat.ts";
import { currentVisit } from "./visits.ts";

/**
 * What's on, on a live stream site (ADR 112). A stream is a post with a video, on one of the
 * participant's visits. It began a set time before that visit started, and from there it runs on
 * the real clock. A channel is someone in the cast who has streams.
 */

const streamNowSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  category: z.string().optional(),
  status: z.enum(["live", "upcoming"]),
  /** When it began, or will. The page plays the video at "now minus this". */
  startedAt: z.iso.datetime(),
  /** How long it is. */
  seconds: z.number(),
  /** How far in it is now. Negative before it starts. */
  secondsIn: z.number(),
  viewers: z.number(),
  posterUrl: z.string().optional(),
  /** The video itself, on the channel's own page while it's live. */
  video: feedAttachmentSchema.optional(),
});

const channelSchema = z.object({
  username: z.string(),
  name: z.string(),
  pictureUrl: z.string().nullable(),
  bio: z.string(),
  badge: z.string().optional(),
  following: z.boolean(),
  followerCount: z.number().optional(),
  /** What it has on now, or coming up on this visit. Absent when it's offline. */
  stream: streamNowSchema.optional(),
  /** When its last stream ended, if it's had one on a visit of theirs. */
  lastLiveAt: z.iso.datetime().optional(),
});
export type Channel = z.infer<typeof channelSchema>;

const errorSchema = z.object({ error: z.string() });
const errors = {
  401: { description: "Not signed in", content: { "application/json": { schema: errorSchema } } },
  404: {
    description: "No such channel, or this isn't a live stream site",
    content: { "application/json": { schema: errorSchema } },
  },
};

const channelsRoute = createRoute({
  method: "get",
  path: "/streams",
  summary: "The channels on a live stream site: live first, then starting soon, then offline",
  responses: {
    200: {
      description: "The channels, and which visit of theirs this is",
      content: {
        "application/json": {
          schema: z.object({ visit: z.number(), channels: z.array(channelSchema) }),
        },
      },
    },
    ...errors,
  },
});

const channelRoute = createRoute({
  method: "get",
  path: "/streams/{username}",
  summary: "One channel, with its stream's video if it's live",
  request: { params: z.object({ username: z.string() }) },
  responses: {
    200: { description: "The channel", content: { "application/json": { schema: channelSchema } } },
    ...errors,
  },
});

interface Profile {
  name?: string;
  bio?: string;
  badge?: string;
  followers?: number;
  picture?: string;
  conditionPictures?: Record<string, string>;
}

type VideoAttachment = Extract<Attachment, { type: "video" }>;

/** A stream as it's kept: a post by someone in the cast, with a video and its stream settings. */
interface StreamRow {
  id: string;
  /** Its id in the study's files, which beats name it by. */
  sourceRef: string | null;
  authorActorId: string;
  title: string | null;
  stream: Stream;
  video: VideoAttachment;
}

/** Every channel as this participant finds it now. Asking counts as being here. */
export async function loadChannels(
  db: Database,
  context: PersonContext,
  mediaPublicUrl: string,
  now: Date,
  /** The channel whose video to include, if it's live. */
  withVideoOf?: string,
): Promise<{ visit: number; channels: (Channel & { streamId?: string; streamRef?: string })[] }> {
  const visit = await currentVisit(db, context, now);
  const visits = await db
    .select()
    .from(schema.visits)
    .where(
      and(eq(schema.visits.worldId, context.worldId), eq(schema.visits.actorId, context.actorId)),
    );
  const visitStart = new Map(visits.map(({ number, startedAt }) => [number, startedAt]));

  const rows = await db
    .select({
      id: schema.content.id,
      sourceRef: schema.content.sourceRef,
      authorActorId: schema.content.authorActorId,
      title: schema.content.title,
      stream: schema.content.stream,
      attachments: schema.content.attachments,
      conditions: schema.content.conditions,
    })
    .from(schema.content)
    .where(
      and(
        eq(schema.content.studyVersionId, context.studyVersionId),
        isNull(schema.content.worldId),
        isNotNull(schema.content.stream),
      ),
    );
  const streams: StreamRow[] = rows.flatMap((row) => {
    const video = row.attachments.find((file): file is VideoAttachment => file.type === "video");
    const forThem = row.conditions.length === 0 || row.conditions.includes(context.conditionKey);
    return row.stream && video && forThem ? [{ ...row, stream: row.stream, video }] : [];
  });

  const cast = await db
    .select()
    .from(schema.actors)
    .where(
      and(eq(schema.actors.studyVersionId, context.studyVersionId), isNull(schema.actors.worldId)),
    );
  const follows = new Set(
    (
      await db
        .select({ id: schema.actorRelations.targetActorId })
        .from(schema.actorRelations)
        .where(
          and(
            eq(schema.actorRelations.worldId, context.worldId),
            eq(schema.actorRelations.actorId, context.actorId),
            eq(schema.actorRelations.kind, "follow"),
          ),
        )
    ).map(({ id }) => id),
  );
  const features = featuresFor(context.settings, context.conditionKey);

  const channels = cast.flatMap((actor) => {
    const theirs = streams.filter(({ authorActorId }) => authorActorId === actor.id);
    if (theirs.length === 0) {
      return [];
    }
    const profile = (actor.profile ?? {}) as Profile;
    // Where each of their streams is, for the visits this participant has had.
    const placed = theirs.flatMap((row) => {
      const startedVisit = visitStart.get(row.stream.visit);
      const seconds = row.video.seconds ?? 0;
      return startedVisit
        ? [{ row, seconds, ...streamAt(row.stream, seconds, startedVisit, now) }]
        : [];
    });
    const onNow = placed
      .filter(({ row, status }) => row.stream.visit === visit.number && status !== "ended")
      // Live before upcoming, then whichever starts first.
      .sort(
        (a, b) =>
          Number(b.status === "live") - Number(a.status === "live") ||
          a.startedAt.getTime() - b.startedAt.getTime(),
      )[0];
    const lastEnded = placed
      .filter(({ status }) => status === "ended")
      .map(({ startedAt, seconds }) => startedAt.getTime() + seconds * 1000)
      .sort((a, b) => b - a)[0];
    const following = follows.has(actor.id);
    const channel: Channel & { streamId?: string; streamRef?: string } = {
      username: actor.username,
      name: profile.name ?? actor.username,
      pictureUrl: pictureUrlOf(profile, context.conditionKey, mediaPublicUrl),
      bio: profile.bio ?? "",
      ...(features.badges && profile.badge ? { badge: profile.badge } : {}),
      following,
      ...(features.followCounts
        ? { followerCount: (profile.followers ?? 0) + (following ? 1 : 0) }
        : {}),
      ...(lastEnded !== undefined ? { lastLiveAt: new Date(lastEnded).toISOString() } : {}),
    };
    if (onNow) {
      const live = onNow.status === "live";
      channel.streamId = onNow.row.id;
      channel.streamRef = onNow.row.sourceRef ?? onNow.row.id;
      channel.stream = {
        id: onNow.row.id,
        title: onNow.row.title ?? "",
        ...(onNow.row.stream.category ? { category: onNow.row.stream.category } : {}),
        status: live ? "live" : "upcoming",
        startedAt: onNow.startedAt.toISOString(),
        seconds: onNow.seconds,
        secondsIn: onNow.secondsIn,
        viewers: viewersAt(
          onNow.row.stream,
          context.seed + onNow.row.stream.visit,
          onNow.secondsIn,
          onNow.seconds,
        ),
        ...(onNow.row.video.poster
          ? { posterUrl: mediaUrl(onNow.row.video.poster, mediaPublicUrl) }
          : {}),
        ...(live && withVideoOf === actor.username
          ? { video: feedAttachment(onNow.row.video, mediaPublicUrl) }
          : {}),
      };
    }
    return [channel];
  });

  const rank = (channel: Channel) =>
    channel.stream?.status === "live" ? 0 : channel.stream ? 1 : 2;
  channels.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (b.stream?.viewers ?? 0) - (a.stream?.viewers ?? 0) ||
      a.username.localeCompare(b.username),
  );
  return { visit: visit.number, channels };
}

/** The channel as it goes to the page, without what's only for the server. */
export const forPage = ({
  streamId: _streamId,
  streamRef: _streamRef,
  ...channel
}: Channel & { streamId?: string; streamRef?: string }) => channel;

/** How long the page can go quiet before coming back counts as joining again. */
const SPELL_GAP_MS = 15 * 1000;

const hereRoute = createRoute({
  method: "post",
  path: "/streams/{username}/here",
  summary:
    "Say a channel's page is open. Answers with the channel, and keeps the record of being there",
  request: {
    params: z.object({ username: z.string() }),
    body: {
      required: true,
      content: { "application/json": { schema: actionMetaSchema.extend(chatAskSchema.shape) } },
    },
  },
  responses: {
    200: {
      description: "The channel, with its chat while it's live",
      content: {
        "application/json": { schema: channelSchema.extend({ chat: chatSchema.optional() }) },
      },
    },
    ...errors,
  },
});

/**
 * Notes that someone is on a live stream now: moves their open spell on, or starts a new one if
 * they've been away from it, which is recorded as joining.
 */
async function noteHere(
  db: Database,
  context: PersonContext,
  stream: { id: string; secondsIn: number; visit: number },
  clientEventId: string,
  now: Date,
) {
  const secondsIn = Math.floor(stream.secondsIn);
  await db.transaction(async (tx) => {
    const [open] = await tx
      .select()
      .from(schema.streamSpells)
      .where(
        and(
          eq(schema.streamSpells.worldId, context.worldId),
          eq(schema.streamSpells.actorId, context.actorId),
          eq(schema.streamSpells.contentId, stream.id),
        ),
      )
      .orderBy(desc(schema.streamSpells.lastSeenAt))
      .limit(1)
      .for("update");
    if (open && now.getTime() - open.lastSeenAt.getTime() <= SPELL_GAP_MS) {
      await tx
        .update(schema.streamSpells)
        .set({ lastSeenAt: now, lastSecondsIn: secondsIn })
        .where(eq(schema.streamSpells.id, open.id));
      return;
    }
    const recorded = await recordEvent(tx, {
      type: "stream.joined",
      payload: { secondsIn, visit: stream.visit },
      worldId: context.worldId,
      studyVersionId: context.studyVersionId,
      participantId: context.participantId,
      conditionId: context.conditionId,
      actorId: context.actorId,
      targetContentId: stream.id,
      source: "participant",
      occurredAt: now,
      clientEventId,
    });
    // A repeat of the same request, such as a retry, already started this spell.
    if (!recorded) {
      return;
    }
    await tx.insert(schema.streamSpells).values({
      worldId: context.worldId,
      actorId: context.actorId,
      contentId: stream.id,
      visit: stream.visit,
      joinedAt: now,
      joinedSecondsIn: secondsIn,
      lastSeenAt: now,
      lastSecondsIn: secondsIn,
    });
  });
}

const chatRoute = createRoute({
  method: "post",
  path: "/streams/{username}/chat",
  summary: "Say something in a live stream's chat",
  request: {
    params: z.object({ username: z.string() }),
    body: {
      required: true,
      content: { "application/json": { schema: actionMetaSchema.extend(chatSendSchema.shape) } },
    },
  },
  responses: {
    200: { description: "Their line", content: { "application/json": { schema: chatLineSchema } } },
    429: {
      description: "A moderator's timeout, or slow mode, is holding them (ADR 114)",
      content: {
        "application/json": {
          schema: z.object({
            error: z.string(),
            why: z.enum(["timeout", "slow"]),
            secondsLeft: z.number(),
            reason: z.string().optional(),
          }),
        },
      },
    },
    400: {
      description: "Empty, or too long",
      content: { "application/json": { schema: errorSchema } },
    },
    409: {
      description: "The stream isn't live",
      content: { "application/json": { schema: errorSchema } },
    },
    ...errors,
  },
});

const heartRoute = createRoute({
  method: "post",
  path: "/streams/{username}/heart",
  summary:
    "Send a heart on a live stream. It can be sent again and again, and counts once a second",
  request: {
    params: z.object({ username: z.string() }),
    body: { required: true, content: { "application/json": { schema: actionMetaSchema } } },
  },
  responses: {
    200: {
      description: "Whether this one was counted",
      content: { "application/json": { schema: z.object({ counted: z.boolean() }) } },
    },
    409: {
      description: "The stream isn't live",
      content: { "application/json": { schema: errorSchema } },
    },
    ...errors,
  },
});

/** The most often a heart counts, for each participant. */
const HEART_EVERY_MS = 1000;

export function createStreamRoutes({
  db,
  mediaPublicUrl,
  writer,
  clock = realClock,
}: ParticipantRouteDependencies) {
  const app = new OpenAPIHono();
  const pleaseSignIn = { error: "Please sign in." };
  const notHere = { error: "This isn't available." };

  app.openapi(channelsRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    if (layoutFor(context.settings) !== "live") {
      return c.json(notHere, 404);
    }
    const { visit, channels } = await loadChannels(db, context, mediaPublicUrl, clock());
    return c.json({ visit, channels: channels.map(forPage) }, 200);
  });

  app.openapi(channelRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const { username } = c.req.valid("param");
    if (layoutFor(context.settings) !== "live") {
      return c.json(notHere, 404);
    }
    const { channels } = await loadChannels(db, context, mediaPublicUrl, clock(), username);
    const channel = channels.find((candidate) => candidate.username === username);
    return channel ? c.json(forPage(channel), 200) : c.json(notHere, 404);
  });

  app.openapi(hereRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const { username } = c.req.valid("param");
    if (layoutFor(context.settings) !== "live") {
      return c.json(notHere, 404);
    }
    const now = clock();
    const { visit, channels } = await loadChannels(db, context, mediaPublicUrl, now, username);
    const channel = channels.find((candidate) => candidate.username === username);
    if (!channel) {
      return c.json(notHere, 404);
    }
    const asked = c.req.valid("json");
    if (channel.stream?.status !== "live") {
      return c.json(forPage(channel), 200);
    }
    const { id, secondsIn, startedAt } = channel.stream;
    await noteHere(db, context, { id, secondsIn, visit }, asked.clientEventId, now);
    // The cast's part in chat (ADR 113): beats set for a moment the stream has reached, and any
    // that are due and need no model, are carried out now, so a line lands within a couple of
    // seconds. One a model has to write is written in the background, as elsewhere.
    await noticeStream(db, context, {
      id,
      ref: channel.streamRef ?? id,
      startedAt: new Date(startedAt),
      secondsIn,
    });
    await catchUp(db, context, { now, writer });
    const chat = await loadChat(
      db,
      context,
      { id, secondsIn, startedAt: new Date(startedAt) },
      asked,
      mediaPublicUrl,
      now,
    );
    return c.json({ ...forPage(channel), chat }, 200);
  });

  /** The channel's stream, if it's live for this participant now, or what to answer instead. */
  async function liveStream(context: PersonContext, username: string, now: Date) {
    if (layoutFor(context.settings) !== "live") {
      return { problem: [notHere, 404] as const };
    }
    const { visit, channels } = await loadChannels(db, context, mediaPublicUrl, now);
    const channel = channels.find((candidate) => candidate.username === username);
    if (!channel) {
      return { problem: [notHere, 404] as const };
    }
    if (channel.stream?.status !== "live") {
      return { problem: [{ error: "This stream isn't live right now." }, 409] as const };
    }
    const { id, secondsIn, startedAt } = channel.stream;
    return {
      stream: { id, ref: channel.streamRef ?? id, secondsIn, startedAt: new Date(startedAt) },
      visit,
    };
  }

  app.openapi(chatRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const now = clock();
    const found = await liveStream(context, c.req.valid("param").username, now);
    if ("problem" in found) {
      const [body, status] = found.problem;
      return c.json(body, status);
    }
    const { text, clientEventId } = c.req.valid("json");
    const line = await sendChat(
      db,
      context,
      found.stream,
      { text, clientEventId },
      mediaPublicUrl,
      now,
      // What their line sets off, noted with it, so a beat never waits on a line that didn't save.
      async (tx, lineId) => {
        const theirs = await tx
          .select({ parentId: schema.content.parentId })
          .from(schema.content)
          .where(
            and(
              eq(schema.content.worldId, context.worldId),
              eq(schema.content.authorActorId, context.actorId),
              eq(schema.content.kind, "chat"),
            ),
          );
        await onParticipantAct(
          tx,
          context,
          {
            action: "chat",
            contentId: lineId,
            nth: theirs.length - 1,
            stream: {
              ref: found.stream.ref,
              nth: theirs.filter(({ parentId }) => parentId === found.stream.id).length - 1,
            },
          },
          now,
        );
      },
    );
    if ("refused" in line) {
      const { why, secondsLeft } = line.refused;
      return c.json(
        {
          error:
            why === "timeout"
              ? `A moderator has timed you out. You can chat again in ${secondsLeft} seconds.`
              : `Slow mode is on. You can chat again in ${secondsLeft} seconds.`,
          ...line.refused,
        },
        429,
      );
    }
    return c.json(line, 200);
  });

  app.openapi(heartRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const now = clock();
    const found = await liveStream(context, c.req.valid("param").username, now);
    if ("problem" in found) {
      const [body, status] = found.problem;
      return c.json(body, status);
    }
    const [recent] = await db
      .select({ id: schema.events.id })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.participantId, context.participantId),
          eq(schema.events.type, "stream.hearted"),
          gt(schema.events.occurredAt, new Date(now.getTime() - HEART_EVERY_MS)),
        ),
      )
      .limit(1);
    if (recent) {
      return c.json({ counted: false }, 200);
    }
    const recorded = await recordEvent(db, {
      type: "stream.hearted",
      payload: { secondsIn: Math.max(0, Math.floor(found.stream.secondsIn)) },
      worldId: context.worldId,
      studyVersionId: context.studyVersionId,
      participantId: context.participantId,
      conditionId: context.conditionId,
      actorId: context.actorId,
      targetContentId: found.stream.id,
      source: "participant",
      occurredAt: now,
      clientEventId: c.req.valid("json").clientEventId,
    });
    return c.json({ counted: recorded !== null }, 200);
  });

  return app;
}
