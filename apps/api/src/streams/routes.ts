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
import { type Database, schema } from "@truman3/db";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { feedAttachment, mediaUrl, pictureUrlOf } from "../feed/build.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { type PersonContext, personFromRequest, realClock } from "../participants/session.ts";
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
): Promise<{ visit: number; channels: (Channel & { streamId?: string })[] }> {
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
    const channel: Channel & { streamId?: string } = {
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
export const forPage = ({ streamId: _streamId, ...channel }: Channel & { streamId?: string }) =>
  channel;

export function createStreamRoutes({
  db,
  mediaPublicUrl,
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

  return app;
}
