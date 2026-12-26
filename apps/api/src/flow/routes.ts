import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  canLeaveFeed,
  civicOn,
  communityPageName,
  currentFlowStep,
  debriefFor,
  debriefPlace,
  eventPayloadSchemas,
  featureOn,
  fillAdWhy,
  fillLinkTemplate,
  hiddenPreviewPagesFor,
  isWebLink,
  LAYOUT_KEYS,
  layoutFor,
  maxPostLengthFor,
  platformFor,
  prerollsFor,
  resolveSitePage,
  sitePageFile,
  sitePagesFor,
  VIDEO_SOUNDS,
  worldsOnArrival,
} from "@truman3/core";
import { type Database, recordEvent, schema, type Transaction } from "@truman3/db";
import { feedSettingsFor } from "@truman3/feed";
import { deleteParticipant } from "@truman3/study-import";
import { and, count, eq, gt, sql } from "drizzle-orm";
import { deleteCookie } from "hono/cookie";
import { actionMetaSchema } from "../actions/request.ts";
import { findVisibleContent } from "../actions/routes.ts";
import { onParticipantAct } from "../director/director.ts";
import { captionsUrl, mediaUrl } from "../feed/build.ts";
import { createTurns } from "../in-turn.ts";
import { isSealed } from "../lab-keys.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import {
  type PersonContext,
  personFromRequest,
  realClock,
  SESSION_COOKIE,
} from "../participants/session.ts";
import { flowElapsedMs, worldStop } from "../participants/world-gate.ts";
import { currentVisit } from "../streams/visits.ts";
import { prolificDeclineUrl, prolificFinishUrl } from "./prolific-exit.ts";

const errorSchema = z.object({ error: z.string() });

const flowStateSchema = z.object({
  step: z.enum(["consent", "account", "page", "feed", "exit", "done"]),
  /** Where they are, to send back when moving on. */
  position: z.number(),
  /** The Markdown text, for steps that show a page, and the exit step's message. */
  pageText: z.string().nullable(),
  /** On the feed step, whether they can choose to finish now. */
  canFinish: z.boolean(),
  /**
   * In a shared world that hasn't started (ADR 67): how many have joined, how many it's for, and
   * when it starts at the latest. Absent once it's started, or in a world of one.
   */
  waiting: z
    .object({ joined: z.number(), size: z.number(), startsBy: z.iso.datetime() })
    .optional(),
  /** Their world is paused for a moment (ADR 110), so the site waits. Absent otherwise. */
  paused: z.boolean().optional(),
  /** Whether others share their world, so the page listens for what they do (ADR 68). */
  shared: z.boolean(),
  /** What their posts must contain. */
  platformStyle: z.enum(["photo", "text", "mixed"]),
  /** Light, dark, or whatever their device uses. */
  theme: z.enum(["light", "dark", "device"]),
  /** The site's main color, or null for the one its kind of site comes with. */
  accent: z.string().nullable(),
  /**
   * What's only for show that the study left out, and what it added, by label. `pages` says which
   * written page an added item opens, at GET /site/{page}, by its label.
   */
  decor: z.object({
    hide: z.array(z.string()),
    add: z.array(z.string()),
    pages: z.record(z.string(), z.string()),
  }),
  /** Which button an "are you sure?" box makes dark. */
  sureButton: z.enum(["goBack", "postAnyway"]),
  videoSound: z.enum(VIDEO_SOUNDS),
  /**
   * Ads before videos in their condition (ADR 97): one before every `every` videos they open, in
   * turn, skippable after `skipAfter` seconds or never. Null where there are none.
   */
  prerolls: z
    .object({
      every: z.number(),
      skipAfter: z.union([z.number(), z.literal("never")]),
      ads: z.array(
        z.object({
          id: z.string(),
          url: z.string(),
          posterUrl: z.string().nullable(),
          captionsUrl: z.string().nullable(),
          advertiser: z.string(),
          label: z.string(),
          link: z.string().nullable(),
          seconds: z.number().nullable(),
        }),
      ),
    })
    .nullable(),
  /** Whether the comment box is always there, or appears on Reply. */
  commentBox: z.enum(["open", "onReply"]),
  /** How posts are arranged. */
  layout: z.enum(LAYOUT_KEYS),
  /** Which building blocks this platform has in their condition. */
  features: z.record(z.string(), z.boolean()),
  /** The most they can write in a post or comment, or null for no limit. */
  maxPostLength: z.number().nullable(),
  /** The tabs on the feed, on a platform with a following feed. */
  feedTabs: z.object({ home: z.string(), following: z.string(), startOnFollowing: z.boolean() }),
  /** Whether they can join and leave spaces, or the study has decided for them. */
  canJoinSpaces: z.boolean(),
  /** Whether they can choose a feed's order, or the study has decided for them. */
  canSort: z.boolean(),
  /** Whether they can choose an order for comments, or the study has decided for them. */
  canSortComments: z.boolean(),
  site: z.object({
    name: z.string(),
    logoUrl: z.string().nullable(),
    faviconUrl: z.string().nullable(),
    /** Whether the study has a page of community rules, at GET /rules. */
    hasRules: z.boolean(),
    /** Whether the site has its own terms of service and privacy policy, at GET /site/{page}. */
    hasTerms: z.boolean(),
    hasPrivacy: z.boolean(),
    /**
     * Every page they can open at GET /site/{page}, by key, title and kind: written ones such as
     * About and Help, settings ones such as Notifications, and preview ones such as Marketplace.
     * Null when the study doesn't have site pages on, where hasTerms and hasPrivacy say all.
     */
    pages: z
      .array(
        z.object({
          key: z.string(),
          title: z.string(),
          kind: z.enum(["written", "settings", "preview"]),
        }),
      )
      .nullable(),
    /**
     * The preview pages this version has that are hidden in their condition, by key, whose controls
     * aren't drawn. A preview page in neither list is one the version has no file for, as one saved
     * before preview pages, whose control still says it isn't available. Empty without site pages.
     */
    hiddenPages: z.array(z.string()),
    /**
     * Whether Video and Short video draw a post's ad label (ADR 132). They didn't before ads could
     * explain themselves, so only a version saved since then, which has the `ad-why` page's file
     * for everyone even where a condition hides it, draws one. False without site pages.
     */
    adLabels: z.boolean(),
    /** What the page for votes and residents is called, where the civic door is on (ADR 122). */
    community: z.string().nullable(),
  }),
});

const flowRoute = createRoute({
  method: "get",
  path: "/me/flow",
  summary: "Which step of the study a participant is on",
  responses: {
    200: {
      description: "Their current step",
      content: { "application/json": { schema: flowStateSchema } },
    },
    401: {
      description: "Not signed in",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const advanceRoute = createRoute({
  method: "post",
  path: "/me/flow/advance",
  summary: "Finish the current step and move on",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: actionMetaSchema.extend({
            /** The step they're finishing, so a double click can't skip one. */
            position: z.number().int().nonnegative(),
          }),
        },
      },
    },
  },
  responses: {
    200: {
      description:
        "Moved on. When this finishes the study, they're out for good, and it says where to send them",
      content: {
        "application/json": {
          schema: z.object({ finished: z.boolean(), redirectUrl: z.string().nullable() }),
        },
      },
    },
    401: {
      description: "Not signed in",
      content: { "application/json": { schema: errorSchema } },
    },
    409: {
      description: "They aren't on that step, or can't leave it yet",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const declineRoute = createRoute({
  method: "post",
  path: "/me/flow/decline",
  summary: "Decline consent, which works like withdrawing",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ position: z.number().int().nonnegative() }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Their data is deleted, and this ID can't enter this study again",
      content: {
        "application/json": {
          schema: z.object({ message: z.string(), redirectUrl: z.string().nullable() }),
        },
      },
    },
    401: {
      description: "Not signed in",
      content: { "application/json": { schema: errorSchema } },
    },
    409: {
      description: "They aren't on a consent step",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

/** Timing the browser reports. Anything that changes state has its own route instead. */
const reportedEventSchema = z.discriminatedUnion("type", [
  actionMetaSchema.extend({
    type: z.literal("page.viewed"),
    payload: eventPayloadSchemas["page.viewed"],
  }),
  actionMetaSchema.extend({
    type: z.literal("decor.pressed"),
    payload: eventPayloadSchemas["decor.pressed"],
  }),
  actionMetaSchema.extend({
    type: z.literal("site_page.opened"),
    payload: eventPayloadSchemas["site_page.opened"],
  }),
  actionMetaSchema.extend({
    type: z.literal("site_page.left"),
    payload: eventPayloadSchemas["site_page.left"],
  }),
  actionMetaSchema.extend({
    type: z.literal("site_page.item_opened"),
    payload: eventPayloadSchemas["site_page.item_opened"],
  }),
  actionMetaSchema.extend({
    type: z.literal("site_page.action_pressed"),
    payload: eventPayloadSchemas["site_page.action_pressed"],
  }),
  actionMetaSchema.extend({
    type: z.literal("search.result_opened"),
    payload: eventPayloadSchemas["search.result_opened"],
  }),
  actionMetaSchema.extend({
    type: z.literal("notifications.filtered"),
    payload: eventPayloadSchemas["notifications.filtered"],
  }),
  actionMetaSchema.extend({
    type: z.literal("session.heartbeat"),
    payload: eventPayloadSchemas["session.heartbeat"],
  }),
  // From the app, through the page inside it (ADR 66).
  ...(["app.opened", "app.closed", "push.permission", "push.opened"] as const).map((type) =>
    actionMetaSchema.extend({ type: z.literal(type), payload: eventPayloadSchemas[type] }),
  ),
  actionMetaSchema.extend({
    type: z.literal("content.viewed"),
    payload: eventPayloadSchemas["content.viewed"],
    targetContentId: z.uuid(),
  }),
  // For a post, it targets the ad's content; for a pre-roll, the payload names the ad.
  actionMetaSchema.extend({
    type: z.literal("ad.why_opened"),
    payload: eventPayloadSchemas["ad.why_opened"],
    targetContentId: z.uuid().optional(),
  }),
  actionMetaSchema.extend({
    type: z.literal("preroll.watched"),
    payload: eventPayloadSchemas["preroll.watched"],
    targetContentId: z.uuid(),
  }),
  actionMetaSchema.extend({
    type: z.literal("video.watched"),
    payload: eventPayloadSchemas["video.watched"],
    targetContentId: z.uuid(),
  }),
]);

/** How much of a video someone has watched, and the last report that's counted in it. */
interface Watched {
  playedMs: number;
  ended: number;
  upTo: number;
}

/**
 * How much of a video someone has watched so far, over every spell recorded. Given what was counted
 * before, it adds only what's been recorded since.
 *
 * It holds up their other reports until this one is saved. Two at once would each miss the other,
 * and a beat that waits for a mark only the two together pass would never happen.
 */
async function watchedSoFar(
  tx: Transaction,
  context: PersonContext,
  contentId: string,
  counted: Watched = { playedMs: 0, ended: 0, upTo: 0 },
): Promise<Watched> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`watched ${context.participantId}`}))`,
  );
  const total = (field: "playedMs" | "ended") =>
    sql<number>`coalesce(sum((${schema.events.payload}->>${sql.raw(`'${field}'`)})::float8), 0)::float8`;
  const [since] = await tx
    .select({
      playedMs: total("playedMs"),
      ended: total("ended"),
      upTo: sql<number>`coalesce(max(${schema.events.id}), 0)::float8`,
    })
    .from(schema.events)
    .where(
      and(
        eq(schema.events.worldId, context.worldId),
        eq(schema.events.participantId, context.participantId),
        eq(schema.events.type, "video.watched"),
        eq(schema.events.targetContentId, contentId),
        gt(schema.events.id, counted.upTo),
      ),
    );
  return since
    ? {
        playedMs: counted.playedMs + since.playedMs,
        ended: counted.ended + since.ended,
        upTo: Math.max(counted.upTo, since.upTo),
      }
    : counted;
}

const reportRoute = createRoute({
  method: "post",
  path: "/events",
  summary:
    "Report timing from the browser: pages viewed, time active, time on content, and videos watched",
  request: {
    body: {
      required: true,
      content: {
        "application/json": {
          schema: z.object({ events: z.array(reportedEventSchema).max(200) }),
        },
      },
    },
  },
  responses: {
    200: {
      description: "Recorded. Repeats and content this participant can't see are ignored",
      content: { "application/json": { schema: z.object({ recorded: z.number() }) } },
    },
    401: {
      description: "Not signed in",
      content: { "application/json": { schema: errorSchema } },
    },
  },
});

const linkValues = ({ participantId, externalId }: PersonContext) => ({
  participantId,
  externalId,
});

/** Finishing is final (ADR 9): they're marked completed, and every session stops working. */
async function finishStudy(
  tx: Transaction,
  context: PersonContext,
  body: { clientEventId: string; occurredAt: string },
) {
  await recordEvent(tx, {
    type: "flow.exited",
    payload: { outcome: "completed" },
    worldId: context.worldId,
    studyVersionId: context.studyVersionId,
    participantId: context.participantId,
    conditionId: context.conditionId,
    actorId: context.actorId,
    source: "participant",
    occurredAt: new Date(body.occurredAt),
    clientEventId: body.clientEventId,
  });
  await tx
    .update(schema.participants)
    .set({ status: "completed" })
    .where(eq(schema.participants.id, context.participantId));
  await tx.delete(schema.sessions).where(eq(schema.sessions.participantId, context.participantId));
}

/**
 * Where a study sends someone, or null if that isn't a web address. New versions can't have one
 * that isn't, but one saved before that was checked could (ADR 135).
 */
function studyLink(template: string, values: Parameters<typeof fillLinkTemplate>[1]) {
  const link = fillLinkTemplate(template, values);
  return isWebLink(link) ? link : null;
}

async function advance(
  db: Database,
  context: PersonContext,
  body: { position: number; clientEventId: string; occurredAt: string },
  now: Date,
): Promise<
  | { outcome: "conflict"; message: string }
  | { outcome: "moved"; finished: boolean; redirectUrl: string | null }
> {
  const elapsedMs = flowElapsedMs(context, now);
  const { settings } = context;
  const { step, position } = currentFlowStep(settings, context.flowPosition, elapsedMs);

  if (body.position !== position) {
    return { outcome: "conflict", message: "This step has already been completed." };
  }

  // A feed step they've reached the end of gets skipped by currentFlowStep, so this is only early.
  if (step?.step === "feed" && !canLeaveFeed(step, elapsedMs)) {
    return { outcome: "conflict", message: "It's not time to finish yet." };
  }

  const isLast = position >= settings.flow.length - 1;

  return db.transaction(async (tx) => {
    if (isLast || step === null) {
      await finishStudy(tx, context, body);
      const template = step?.step === "exit" ? step.redirect : undefined;
      return {
        outcome: "moved" as const,
        finished: true,
        redirectUrl: template
          ? studyLink(template, linkValues(context))
          : await prolificFinishUrl(tx, context),
      };
    }

    await recordEvent(tx, {
      type: "flow.step_completed",
      payload: { step: step.step },
      worldId: context.worldId,
      studyVersionId: context.studyVersionId,
      participantId: context.participantId,
      conditionId: context.conditionId,
      actorId: context.actorId,
      source: "participant",
      occurredAt: new Date(body.occurredAt),
      clientEventId: body.clientEventId,
    });
    await tx
      .update(schema.participants)
      .set({ flowPosition: position + 1 })
      .where(eq(schema.participants.id, context.participantId));

    return { outcome: "moved" as const, finished: false, redirectUrl: null };
  });
}

/** One video report at a time for each participant, since they'd wait for each other anyway. */
const inTurn = createTurns();

export function createFlowRoutes({
  db,
  storage,
  mediaPublicUrl,
  clock = realClock,
  labKeys,
}: ParticipantRouteDependencies) {
  const app = new OpenAPIHono();
  const pleaseSignIn = { error: "Please sign in." };

  /** Their context with the recruitment ID opened, for a link that carries it (ADR 82). */
  const withOpenId = async (context: PersonContext): Promise<PersonContext> => {
    if (!isSealed(context.externalId)) {
      return context;
    }
    const sealer = await labKeys?.forStudyVersion(db, context.studyVersionId);
    if (!sealer) {
      throw new Error("This participant's ID is sealed, and this server has no keys to open it.");
    }
    return { ...context, externalId: sealer.open(context.externalId) };
  };

  app.openapi(flowRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }

    const [version] = await db
      .select({ pages: schema.studyVersions.pages })
      .from(schema.studyVersions)
      .where(eq(schema.studyVersions.id, context.studyVersionId));
    const pages = (version?.pages ?? {}) as Record<string, string>;

    const elapsedMs = flowElapsedMs(context, clock());
    const { step, position } = currentFlowStep(context.settings, context.flowPosition, elapsedMs);
    const { site } = context.settings;
    // A shared world waiting for people doesn't start anyone's study time until it does.
    const waiting =
      context.worldMode === "shared" && elapsedMs < 0
        ? {
            joined:
              (
                await db
                  .select({ total: count() })
                  .from(schema.worldMemberships)
                  .where(eq(schema.worldMemberships.worldId, context.worldId))
              )[0]?.total ?? 0,
            size: worldsOnArrival(context.settings)?.size ?? 0,
            startsBy: context.worldStartedAt.toISOString(),
          }
        : null;
    const feedSettings = feedSettingsFor(context.settings, context.conditionKey);

    return c.json(
      {
        step: step?.step ?? ("done" as const),
        position,
        pageText: (() => {
          const text =
            step && "page" in step
              ? (pages[step.page] ?? "")
              : step?.step === "exit"
                ? (step.message ?? null)
                : null;
          const debrief =
            position === debriefPlace(context.settings)?.position
              ? debriefFor(context.settings, pages, context.conditionKey)
              : null;
          return debrief ? (text ? `${text}\n\n${debrief}` : debrief) : text;
        })(),
        canFinish: step ? canLeaveFeed(step, elapsedMs) : false,
        ...(waiting ? { waiting } : {}),
        ...(worldStop(context, clock()) === "paused" ? { paused: true } : {}),
        shared: context.worldMode === "shared",
        ...platformFor(context.settings, context.conditionKey),
        prerolls: (() => {
          const prerolls = prerollsFor(context.settings, context.conditionKey);
          return prerolls
            ? {
                every: prerolls.every,
                skipAfter: prerolls.skipAfter,
                ads: prerolls.ads.map((ad) => ({
                  id: ad.id,
                  url: mediaUrl(ad.video, mediaPublicUrl),
                  posterUrl: ad.poster ? mediaUrl(ad.poster, mediaPublicUrl) : null,
                  captionsUrl: ad.captions ? captionsUrl(ad.captions, mediaPublicUrl) : null,
                  advertiser: ad.advertiser,
                  label: ad.label,
                  link: ad.link && isWebLink(ad.link) ? ad.link : null,
                  seconds: ad.videoDetails?.seconds ?? null,
                  why: ad.why ? fillAdWhy(ad.why, site.name) : null,
                })),
              }
            : null;
        })(),
        maxPostLength: maxPostLengthFor(context.settings, context.conditionKey),
        feedTabs: {
          home: feedSettings.homeTabLabel ?? "For you",
          following: feedSettings.followingTabLabel ?? "Following",
          startOnFollowing: feedSettings.startOnFollowing ?? false,
        },
        site: {
          name: site.name,
          logoUrl: site.logo ? mediaUrl(site.logo, mediaPublicUrl) : null,
          faviconUrl: site.favicon ? mediaUrl(site.favicon, mediaPublicUrl) : null,
          hasRules: Boolean(site.rules && pages[site.rules]),
          hasTerms: Boolean(site.terms && pages[site.terms]),
          hasPrivacy: Boolean(site.privacy && pages[site.privacy]),
          pages: sitePagesFor(context.settings, pages, context.conditionKey),
          hiddenPages: hiddenPreviewPagesFor(context.settings, pages, context.conditionKey),
          adLabels:
            Boolean(context.settings.sitePages) && pages[sitePageFile("ad-why")] !== undefined,
          community: civicOn(context.settings) ? communityPageName(context.settings) : null,
        },
      },
      200,
    );
  });

  app.openapi(advanceRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }

    const result = await advance(db, await withOpenId(context), c.req.valid("json"), clock());
    if (result.outcome === "conflict") {
      return c.json({ error: result.message }, 409);
    }
    return c.json({ finished: result.finished, redirectUrl: result.redirectUrl }, 200);
  });

  app.openapi(declineRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }

    const elapsedMs = flowElapsedMs(context, clock());
    const { step, position } = currentFlowStep(context.settings, context.flowPosition, elapsedMs);
    if (step?.step !== "consent" || c.req.valid("json").position !== position) {
      return c.json({ error: "This can't be declined now." }, 409);
    }

    // Worked out first, since deleting removes what they're based on.
    const redirectUrl = step.declineRedirect
      ? studyLink(step.declineRedirect, linkValues(await withOpenId(context)))
      : await prolificDeclineUrl(db, context);
    await deleteParticipant(db, storage, context.participantId, "declined consent", "participant");
    deleteCookie(c, SESSION_COOKIE, { path: "/" });

    return c.json(
      {
        message: step.declineMessage ?? "You've chosen not to take part. You can close this page.",
        redirectUrl,
      },
      200,
    );
  });

  app.openapi(reportRoute, async (c) => {
    const context = await personFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }

    const now = clock();
    // On a live stream site, what's on depends on the visit, and reporting in is being here.
    if (layoutFor(context.settings) === "live") {
      await currentVisit(db, context, now);
    }
    const common = {
      worldId: context.worldId,
      studyVersionId: context.studyVersionId,
      participantId: context.participantId,
      conditionId: context.conditionId,
      actorId: context.actorId,
      source: "participant" as const,
    };

    // The version's pages, read the first time an event needs them.
    let versionPages: Record<string, string> | null = null;
    const pagesOfVersion = async () => {
      if (versionPages === null) {
        const [version] = await db
          .select({ pages: schema.studyVersions.pages })
          .from(schema.studyVersions)
          .where(eq(schema.studyVersions.id, context.studyVersionId));
        versionPages = (version?.pages ?? {}) as Record<string, string>;
      }
      return versionPages;
    };

    // How much of each video they've watched, added up once and then added to.
    const watched = new Map<string, Watched>();
    let recorded = 0;
    for (const event of c.req.valid("json").events) {
      const meta = {
        ...common,
        occurredAt: new Date(event.occurredAt),
        clientEventId: event.clientEventId,
      };

      if (event.type === "content.viewed") {
        const visible = await findVisibleContent(db, context, event.targetContentId, now);
        if (!visible) {
          continue;
        }
        const stored = await db.transaction(async (tx) => {
          const result = await recordEvent(tx, {
            ...meta,
            type: event.type,
            payload: event.payload,
            targetContentId: event.targetContentId,
          });
          if (result) {
            await tx
              .insert(schema.contentInteractions)
              .values({
                worldId: context.worldId,
                actorId: context.actorId,
                contentId: event.targetContentId,
                kind: "view",
              })
              .onConflictDoNothing();
          }
          return result;
        });
        recorded += stored ? 1 : 0;
      } else if (event.type === "video.watched" || event.type === "preroll.watched") {
        // Only a video they could see.
        if (!(await findVisibleContent(db, context, event.targetContentId, now))) {
          continue;
        }
        const { targetContentId } = event;
        const save = () =>
          db.transaction(async (tx) => {
            const before =
              event.type === "video.watched"
                ? await watchedSoFar(tx, context, targetContentId, watched.get(targetContentId))
                : null;
            if (before) {
              watched.set(targetContentId, before);
            }
            const result = await recordEvent(tx, {
              ...meta,
              type: event.type,
              payload: event.payload,
              targetContentId,
            });
            // Beats that wait for watching (ADR 100), in the same step as the record of it.
            if (result && before && event.type === "video.watched") {
              const after = {
                playedMs: before.playedMs + event.payload.playedMs,
                ended: before.ended + event.payload.ended,
                upTo: result.id,
              };
              watched.set(targetContentId, after);
              const [video] = await tx
                .select({ authorActorId: schema.content.authorActorId })
                .from(schema.content)
                .where(eq(schema.content.id, targetContentId));
              await onParticipantAct(
                tx,
                context,
                {
                  action: "watch",
                  contentId: targetContentId,
                  ...(video ? { targetActorId: video.authorActorId } : {}),
                  nth: 0,
                  watched: {
                    beforeMs: before.playedMs,
                    nowMs: after.playedMs,
                    endedBefore: before.ended,
                    endedNow: after.ended,
                  },
                },
                now,
              );
            }
            return result;
          });
        const stored =
          event.type === "video.watched" ? await inTurn(context.participantId, save) : await save();
        recorded += stored ? 1 : 0;
      } else if (event.type === "ad.why_opened") {
        // Only where the control is: the condition has the `ad-why` page (hiding it removes the
        // control even from an ad with its own text), and only for an ad they could see. A post's
        // ref comes from the post, not from the browser.
        const page = resolveSitePage(
          context.settings,
          await pagesOfVersion(),
          context.conditionKey,
          "ad-why",
        );
        if (!page) {
          continue;
        }
        let payload = event.payload;
        if (event.payload.kind === "post") {
          const visible = event.targetContentId
            ? await findVisibleContent(db, context, event.targetContentId, now)
            : null;
          if (!visible?.adLabel || !featureOn(context.settings, context.conditionKey, "ads")) {
            continue;
          }
          payload = { ...event.payload, ad: visible.sourceRef ?? event.payload.ad };
        } else {
          const ads = prerollsFor(context.settings, context.conditionKey)?.ads ?? [];
          if (event.targetContentId || !ads.some(({ id }) => id === event.payload.ad)) {
            continue;
          }
        }
        const stored = await recordEvent(db, {
          ...meta,
          type: event.type,
          payload,
          ...(event.targetContentId ? { targetContentId: event.targetContentId } : {}),
        });
        recorded += stored ? 1 : 0;
      } else if (event.type === "page.viewed") {
        const stored = await recordEvent(db, { ...meta, type: event.type, payload: event.payload });
        recorded += stored ? 1 : 0;
      } else {
        const stored = await recordEvent(db, { ...meta, type: event.type, payload: event.payload });
        recorded += stored ? 1 : 0;
      }
    }

    return c.json({ recorded }, 200);
  });

  return app;
}
