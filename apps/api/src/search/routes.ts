import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  featureOn,
  MAX_SEARCH_LENGTH,
  matchesSearch,
  type SearchPerson,
  type SearchSpace,
  searchResponseSchema,
} from "@truman3/core";
import { recordEvent, schema } from "@truman3/db";
import { and, desc, eq, isNull, or } from "drizzle-orm";
import { participantEvent } from "../actions/request.ts";
import { buildFeedAndCount, loadSpacesFor, pictureUrlOf } from "../feed/build.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { participantFromRequest, realClock, theirEvents } from "../participants/session.ts";

const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: z.object({ error: z.string() }) } },
});

const TABS = ["top", "posts", "people", "spaces"] as const;
/** What "top" shows of each list, which the other tabs show in full. */
const TOP_POSTS = 5;
const TOP_PEOPLE = 3;
const RECENT = 5;

const searchRoute = createRoute({
  method: "get",
  path: "/search",
  summary: "What a search finds, among what this participant could already see",
  request: {
    query: z.object({
      q: z.string().trim().min(1).max(MAX_SEARCH_LENGTH),
      tab: z.enum(TABS).default("top"),
      /** One id per submission. A repeat of the same id is not recorded again. */
      s: z.uuid().optional(),
    }),
  },
  responses: {
    200: {
      description: "What it found",
      content: { "application/json": { schema: searchResponseSchema } },
    },
    400: errorResponse("Nothing to search for, or too long"),
    401: errorResponse("Not signed in"),
    403: errorResponse("Search is off in this condition"),
  },
});

const recentRoute = createRoute({
  method: "get",
  path: "/search/recent",
  summary: "The last few things this participant searched for",
  responses: {
    200: {
      description: "Newest first",
      content: { "application/json": { schema: z.object({ queries: z.array(z.string()) }) } },
    },
    401: errorResponse("Not signed in"),
    403: errorResponse("Search is off in this condition"),
  },
});

const pleaseSignIn = { error: "Please sign in." };
const featureOff = { error: "This isn't part of this platform." };

export function createSearchRoutes({
  db,
  mediaPublicUrl,
  clock = realClock,
}: ParticipantRouteDependencies) {
  const app = new OpenAPIHono({
    // A query that's empty or too long is a plain 400.
    defaultHook: (result, c) =>
      result.success ? undefined : c.json({ error: "Search for 1 to 100 characters." }, 400),
  });

  app.openapi(searchRoute, async (c) => {
    const context = await participantFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const on = (feature: "search" | "spaces" | "badges") =>
      featureOn(context.settings, context.conditionKey, feature);
    if (!on("search")) {
      return c.json(featureOff, 403);
    }
    const { q: query, tab, s: submission } = c.req.valid("query");
    const now = clock();

    // Posts go through the feed, so search shows nothing the feed wouldn't. Only the posts it
    // returns are recorded as shown: none on People or Communities, the first few on Top.
    const found = await buildFeedAndCount({ db, mediaPublicUrl }, context, {
      now,
      surface: "search",
      search: query,
      limit: tab === "top" ? TOP_POSTS : tab === "posts" ? undefined : 0,
    });

    const cast = await db
      .select()
      .from(schema.actors)
      .where(
        and(
          eq(schema.actors.studyVersionId, context.studyVersionId),
          or(isNull(schema.actors.worldId), eq(schema.actors.worldId, context.worldId)),
        ),
      );
    const people: SearchPerson[] = cast.flatMap((actor) => {
      const profile = actor.profile as {
        name?: string;
        bio?: string;
        badge?: string;
        picture?: string;
        conditionPictures?: Record<string, string>;
      };
      const name = profile.name ?? actor.username;
      const visible =
        actor.id !== context.actorId &&
        actor.driver !== "withdrawn" &&
        actor.driver !== "outside" &&
        (actor.conditions.length === 0 || actor.conditions.includes(context.conditionKey));
      if (
        !visible ||
        ![name, actor.username, profile.bio ?? ""].some((text) => matchesSearch(text, query))
      ) {
        return [];
      }
      return [
        {
          username: actor.username,
          name,
          pictureUrl: pictureUrlOf(profile, context.conditionKey, mediaPublicUrl),
          ...(profile.badge && on("badges") ? { badge: profile.badge } : {}),
          ...(profile.bio ? { bio: profile.bio } : {}),
        },
      ];
    });

    const spaces: SearchSpace[] = on("spaces")
      ? (await loadSpacesFor(db, context))
          .filter((space) =>
            [space.name, space.key, space.description ?? ""].some((text) =>
              matchesSearch(text, query),
            ),
          )
          .map((space) => ({
            key: space.key,
            name: space.name,
            ...(space.description ? { description: space.description } : {}),
          }))
      : [];

    await db.transaction(async (tx) => {
      await recordEvent(tx, {
        ...participantEvent(context, now.toISOString(), submission ?? crypto.randomUUID()),
        type: "search.submitted",
        // Totals found, before the cap on top, whichever tab they were on.
        payload: { query, tab, posts: found.total, people: people.length, spaces: spaces.length },
      });
    });

    return c.json(
      {
        posts: found.posts,
        people: tab === "people" ? people : tab === "top" ? people.slice(0, TOP_PEOPLE) : [],
        spaces: tab === "spaces" || tab === "top" ? spaces : [],
      },
      200,
    );
  });

  app.openapi(recentRoute, async (c) => {
    const context = await participantFromRequest(c, db, clock());
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    if (!featureOn(context.settings, context.conditionKey, "search")) {
      return c.json(featureOff, 403);
    }
    const rows = await db
      .select({ payload: schema.events.payload })
      .from(schema.events)
      .where(
        and(
          eq(schema.events.worldId, context.worldId),
          theirEvents(context),
          eq(schema.events.type, "search.submitted"),
        ),
      )
      .orderBy(desc(schema.events.id));
    const queries: string[] = [];
    for (const { payload } of rows) {
      const { query } = payload as { query: string };
      if (!queries.includes(query)) {
        queries.push(query);
        if (queries.length === RECENT) {
          break;
        }
      }
    }
    return c.json({ queries }, 200);
  });

  return app;
}
