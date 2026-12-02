import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { civicOn, communityPageName, type Motion } from "@truman3/core";
import { type Database, recordEvent, schema } from "@truman3/db";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { countsOf, findVote, type VoteRow, voteState } from "../commons/civic.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import {
  isPerson,
  type ParticipantContext,
  participantFromRequest,
  realClock,
} from "../participants/session.ts";
import { actionMetaSchema, participantEvent } from "./request.ts";

/**
 * The civic door from inside a world (ADR 122): its people read the open votes, choose, and raise
 * motions. People are participants, and stand-ins in a simulated world. A resident can read, but
 * never choose or raise. What's for named people only is never sent to anyone else, and a vote's
 * counts aren't sent until it closes.
 */

const errorSchema = z.object({ error: z.string(), code: z.string().optional() });
const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: errorSchema } },
});
const okResponse = {
  description: "Recorded",
  content: { "application/json": { schema: z.object({ ok: z.literal(true) }) } },
};

const communityVoteSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Who it's about, by the name the page shows. Never by pseudonym. */
  aboutName: z.string().optional(),
  items: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      choices: z.array(z.object({ id: z.string(), text: z.string() })),
    }),
  ),
  needed: z.number().optional(),
  closesAt: z.string(),
  state: z.enum(["open", "closed"]),
  /** This person's choice in each item they've chosen in. */
  mine: z.record(z.string(), z.string()),
  /** How many chose each choice, once the vote has closed. */
  counts: z.record(z.string(), z.record(z.string(), z.number())).optional(),
});

const communityRoute = createRoute({
  method: "get",
  path: "/community",
  summary: "The world's residents, and the votes and motions open to this person",
  responses: {
    200: {
      description: "What the page shows",
      content: {
        "application/json": {
          schema: z.object({
            name: z.string(),
            residents: z.array(z.object({ username: z.string(), name: z.string() })),
            votes: z.array(communityVoteSchema),
            motions: z.array(z.object({ id: z.string(), title: z.string() })),
          }),
        },
      },
    },
    401: errorResponse("Not signed in"),
    404: errorResponse("Not a world with the civic door"),
  },
});

const chooseRoute = createRoute({
  method: "post",
  path: "/votes/{id}/choose",
  summary: "Choose in one item of a vote. Choosing again replaces it",
  request: {
    params: z.object({ id: z.string() }),
    body: {
      required: true,
      content: {
        "application/json": {
          schema: actionMetaSchema.extend({ itemId: z.string(), choiceId: z.string() }),
        },
      },
    },
  },
  responses: {
    200: okResponse,
    401: errorResponse("Not signed in"),
    403: errorResponse("Only the world's people vote"),
    404: errorResponse("No such vote for this person"),
    409: errorResponse("The vote has closed"),
    422: errorResponse("The vote has no such item or choice"),
  },
});

const raiseRoute = createRoute({
  method: "post",
  path: "/motions/{id}/raise",
  summary: "Raise a motion the Long Commons offers, such as a recall",
  request: {
    params: z.object({ id: z.string() }),
    body: { required: true, content: { "application/json": { schema: actionMetaSchema } } },
  },
  responses: {
    200: okResponse,
    401: errorResponse("Not signed in"),
    403: errorResponse("Only the world's people raise motions"),
    404: errorResponse("No such motion for this person"),
  },
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How the record names this person, as `only` names people. */
const pseudonymOf = (context: ParticipantContext) =>
  isPerson(context) ? context.participantId : context.actorId;

/** Whether this is one of the world's people: a participant, or a stand-in. */
const votes = (context: ParticipantContext) =>
  isPerson(context) || context.seat?.kind === "stand-in";

/** Whether something with `only` is for this person. */
const isFor = (only: readonly string[] | null | undefined, context: ParticipantContext) =>
  !only || only.includes(pseudonymOf(context) ?? "");

export function createCivicRoutes({ db, clock = realClock }: ParticipantRouteDependencies) {
  const app = new OpenAPIHono();
  const pleaseSignIn = { error: "Please sign in." };
  const noDoor = { error: "This isn't part of this platform." };

  /** The world, if it's made on request and has the civic door, for this person. */
  const civicWorld = async (context: ParticipantContext) => {
    if (!civicOn(context.settings)) {
      return null;
    }
    const [world] = await db
      .select()
      .from(schema.worlds)
      .where(eq(schema.worlds.id, context.worldId));
    return world ?? null;
  };

  app.openapi(communityRoute, async (c) => {
    const now = clock();
    const context = await participantFromRequest(c, db, now);
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const world = await civicWorld(context);
    if (!world) {
      return c.json(noDoor, 404);
    }
    const residents = await db
      .select({ username: schema.actors.username, profile: schema.actors.profile })
      .from(schema.seats)
      .innerJoin(schema.actors, eq(schema.actors.id, schema.seats.actorId))
      .where(
        and(
          eq(schema.seats.worldId, world.id),
          eq(schema.seats.kind, "resident"),
          isNull(schema.seats.removedAt),
        ),
      )
      .orderBy(schema.actors.username);
    const rows = (
      await db
        .select()
        .from(schema.worldVotes)
        .where(eq(schema.worldVotes.worldId, world.id))
        .orderBy(schema.worldVotes.closesAt)
    ).filter((vote) => isFor(vote.only, context));
    // Who a vote is about, named as the page names members. A pseudonym never leaves.
    const abouts = [...new Set(rows.flatMap(({ about }) => (about ? [about] : [])))];
    const named = abouts.length
      ? await db
          .select({
            id: schema.actors.id,
            participantId: schema.actors.participantId,
            username: schema.actors.username,
            profile: schema.actors.profile,
          })
          .from(schema.actors)
          .where(
            and(
              eq(schema.actors.worldId, world.id),
              or(
                inArray(
                  schema.actors.id,
                  abouts.filter((id) => UUID.test(id)),
                ),
                inArray(
                  schema.actors.participantId,
                  abouts.filter((id) => UUID.test(id)),
                ),
              ),
            ),
          )
      : [];
    const nameOf = (pseudonym: string) => {
      const actor = named.find(
        ({ id, participantId }) => id === pseudonym || participantId === pseudonym,
      );
      return actor ? ((actor.profile as { name?: string }).name ?? actor.username) : undefined;
    };
    const shown = await Promise.all(
      rows.map(async (vote) => {
        const choices = await db
          .select({
            actorId: schema.voteChoices.actorId,
            itemId: schema.voteChoices.itemId,
            choiceId: schema.voteChoices.choiceId,
          })
          .from(schema.voteChoices)
          .where(eq(schema.voteChoices.voteId, vote.id));
        const state = voteState(vote, world, now);
        return {
          id: vote.id,
          title: vote.title,
          ...(vote.about && nameOf(vote.about) ? { aboutName: nameOf(vote.about) as string } : {}),
          items: vote.items,
          ...(vote.needed !== null ? { needed: vote.needed } : {}),
          closesAt: vote.closesAt.toISOString(),
          state,
          mine: Object.fromEntries(
            choices
              .filter(({ actorId }) => actorId === context.actorId)
              .map(({ itemId, choiceId }) => [itemId, choiceId]),
          ),
          // Counts wait until a vote closes, so nobody follows the count (the design's Q2).
          ...(state === "closed" ? { counts: countsOf(vote, choices).counts } : {}),
        };
      }),
    );
    const motions = ((world.motions ?? []) as Motion[])
      .filter((motion) => !motion.about && isFor(motion.only, context))
      .map(({ id, title }) => ({ id, title }));
    return c.json(
      {
        name: communityPageName(context.settings),
        residents: residents.map(({ username, profile }) => ({
          username,
          name: (profile as { name?: string }).name ?? username,
        })),
        votes: shown,
        motions,
      },
      200,
    );
  });

  app.openapi(chooseRoute, async (c) => {
    const now = clock();
    const context = await participantFromRequest(c, db, now);
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const world = await civicWorld(context);
    const vote: VoteRow | null = world
      ? await findVote(db, world.id, c.req.valid("param").id)
      : null;
    if (!world || !vote || !isFor(vote.only, context)) {
      return c.json({ error: "There's no such vote." }, 404);
    }
    if (!votes(context)) {
      return c.json({ error: "Only the world's people vote." }, 403);
    }
    if (voteState(vote, world, now) === "closed") {
      return c.json({ error: "This vote has closed.", code: "vote-closed" }, 409);
    }
    const body = c.req.valid("json");
    const item = vote.items.find(({ id }) => id === body.itemId);
    if (!item?.choices.some(({ id }) => id === body.choiceId)) {
      return c.json({ error: "This vote has no such item or choice." }, 422);
    }
    const taken = await db.transaction(async (tx) => {
      // Lock the world and the vote, and look again. Closing either updates its row, so it waits
      // for this choice or this choice waits for it, and none lands after a close.
      const [lockedWorld] = await tx
        .select()
        .from(schema.worlds)
        .where(eq(schema.worlds.id, world.id))
        .for("share");
      const [locked] = await tx
        .select()
        .from(schema.worldVotes)
        .where(eq(schema.worldVotes.id, vote.id))
        .for("update");
      if (!lockedWorld || !locked || voteState(locked, lockedWorld, now) === "closed") {
        return false;
      }
      await tx
        .insert(schema.voteChoices)
        .values({
          voteId: vote.id,
          actorId: context.actorId,
          itemId: body.itemId,
          choiceId: body.choiceId,
          chosenAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.voteChoices.voteId,
            schema.voteChoices.actorId,
            schema.voteChoices.itemId,
          ],
          set: { choiceId: sql`excluded.choice_id`, chosenAt: sql`excluded.chosen_at` },
        });
      await recordEvent(tx, {
        ...participantEvent(context, body.occurredAt, body.clientEventId),
        type: "vote.cast",
        payload: { voteId: vote.id, itemId: body.itemId, choiceId: body.choiceId },
      });
      return true;
    });
    if (!taken) {
      return c.json({ error: "This vote has closed.", code: "vote-closed" }, 409);
    }
    return c.json({ ok: true as const }, 200);
  });

  app.openapi(raiseRoute, async (c) => {
    const now = clock();
    const context = await participantFromRequest(c, db, now);
    if (!context) {
      return c.json(pleaseSignIn, 401);
    }
    const world = await civicWorld(context);
    const motion = ((world?.motions ?? []) as Motion[]).find(
      ({ id }) => id === c.req.valid("param").id,
    );
    if (!world || !motion || !isFor(motion.only, context)) {
      return c.json({ error: "There's no such motion." }, 404);
    }
    if (!votes(context)) {
      return c.json({ error: "Only the world's people raise motions." }, 403);
    }
    const body = c.req.valid("json");
    await recordEvent(db as Database, {
      ...participantEvent(context, body.occurredAt, body.clientEventId),
      type: "motion.raised",
      payload: { motionId: motion.id },
    });
    return c.json({ ok: true as const }, 200);
  });

  return app;
}

/**
 * What a member's profile adds on a site with the civic door: a seat's document, such as its
 * mandate, and the motions about them, as far as `only` lets this person see them (ADR 122).
 */
export async function civicProfile(
  db: Database,
  context: ParticipantContext,
  actorId: string,
): Promise<{
  document?: { title: string; text: string };
  motions?: { id: string; title: string }[];
}> {
  if (!civicOn(context.settings)) {
    return {};
  }
  const [seat] = await db
    .select({ document: schema.seats.document })
    .from(schema.seats)
    .where(and(eq(schema.seats.actorId, actorId), isNull(schema.seats.removedAt)));
  const [world] = await db
    .select({ motions: schema.worlds.motions })
    .from(schema.worlds)
    .where(eq(schema.worlds.id, context.worldId));
  const document =
    seat?.document && isFor(seat.document.only, context)
      ? { title: seat.document.title, text: seat.document.text }
      : undefined;
  const motions = ((world?.motions ?? []) as Motion[])
    .filter((motion) => motion.about === actorId && isFor(motion.only, context))
    .map(({ id, title }) => ({ id, title }));
  return {
    ...(document ? { document } : {}),
    ...(motions.length > 0 ? { motions } : {}),
  };
}

/**
 * A notification for each vote that has opened for one of the world's people and is still open,
 * unread if it opened since they last looked at their notifications (ADR 122). Worked out from the votes, so
 * nothing is stored, and one that isn't for them is never there.
 */
export async function voteNotifications(
  db: Database,
  context: ParticipantContext,
  viewedAt: Date | null | undefined,
  now: Date,
) {
  // Only people vote, so a resident is never told a vote has opened.
  if (!civicOn(context.settings) || !votes(context)) {
    return [];
  }
  const [world] = await db
    .select()
    .from(schema.worlds)
    .where(eq(schema.worlds.id, context.worldId));
  if (!world) {
    return [];
  }
  const rows = await db
    .select()
    .from(schema.worldVotes)
    .where(eq(schema.worldVotes.worldId, world.id));
  return rows
    .filter((vote) => isFor(vote.only, context) && voteState(vote, world, now) === "open")
    .map((vote) => ({
      key: `vote:${vote.id}`,
      type: "vote" as const,
      actors: [],
      targetKind: "vote" as const,
      targetName: vote.title,
      targetIsTheirs: false,
      targetBody: "",
      postId: null,
      commentId: null,
      targetImageUrl: null,
      replyBody: null,
      reason: null,
      at: vote.createdAt.toISOString(),
      unread: !viewedAt || vote.createdAt > viewedAt,
    }));
}
