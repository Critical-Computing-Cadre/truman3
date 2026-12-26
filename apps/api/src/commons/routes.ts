import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  About,
  ActRequest,
  ActResult,
  CatalogAction,
  COMMONS_CONTRACT,
  JoinLink,
  LookRequest,
  LookResult,
  Motions,
  NewJoinLink,
  NewSeat,
  NewVote,
  NewWorld,
  Placed,
  RecordPage,
  Refusal,
  Scheduled,
  Seat,
  SeatDocument,
  Vote,
  World,
} from "@truman3/core";
import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { studyAddress } from "../admin/addresses.ts";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { loadSeatContext, realClock } from "../participants/session.ts";
import { createRateLimiter } from "../rate-limit.ts";
import { act, alreadyDone, look, type Site, whyNot } from "./act.ts";
import { catalogFor } from "./catalog.ts";
import {
  civicOpenForStudy,
  closeVote,
  describeVote,
  findVote,
  openVote,
  setDocument,
  setMotions,
} from "./civic.ts";
import { type Grant, grantFromRequest, refuse } from "./grant.ts";
import { makeJoinLink } from "./join-links.ts";
import { readRecord } from "./record.ts";
import { changeSeat, describeSeat, findSeat, makeSeat } from "./seats.ts";
import { doorOpenForStudy, placeItem, scheduleItems, writeDueItems } from "./watched.ts";
import { atWorldTime } from "./world-clock.ts";
import {
  changeWorld,
  describeWorld,
  findMadeWorld,
  inTurn,
  isMade,
  type MadeWorldRow,
  makeWorld,
  moveClock,
  timeIn,
} from "./worlds.ts";

/**
 * What Truman offers something outside it that holds a commons grant, under /commons/v0. The
 * routes and their shapes follow the Long Commons platform contract. ADR 110.
 */

/** How many calls one grant may make in a minute. */
const CALLS_PER_MINUTE = 600;

export type CommonsEnv = { Variables: { grant: Grant } };

type SeatContext = Context<
  CommonsEnv,
  "/commons/v0/seats/:seatId" | "/commons/v0/seats/:seatId/pause"
>;

const refusal = (description: string) => ({
  description,
  content: { "application/json": { schema: Refusal } },
});
/** What any route here can answer instead. */
export const refusals = {
  401: refusal("No grant, or one that's been revoked or has expired"),
  403: refusal("A version of a study this grant isn't for"),
  404: refusal("No such world or seat for this grant, whether or not one exists elsewhere"),
  409: refusal("Not possible in the state it's in"),
  422: refusal("The request doesn't fit"),
  429: refusal("Too many calls"),
};

const aboutRoute = createRoute({
  method: "get",
  path: "/commons/v0/about",
  summary: "Which contract this Truman follows, and which of its doors are open",
  security: [{ grant: [] }],
  responses: {
    200: { description: "About", content: { "application/json": { schema: About } } },
    ...refusals,
  },
});

const worldReply = {
  200: { description: "The world", content: { "application/json": { schema: World } } },
  ...refusals,
};
const worldParams = z.object({ worldId: z.string() });

const makeWorldRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds",
  summary: "Make a shared world from a saved version of the grant's study",
  security: [{ grant: [] }],
  request: { body: { required: true, content: { "application/json": { schema: NewWorld } } } },
  responses: worldReply,
});

const readWorldRoute = createRoute({
  method: "get",
  path: "/commons/v0/worlds/{worldId}",
  summary: "How a made world is now",
  security: [{ grant: [] }],
  request: { params: worldParams },
  responses: worldReply,
});

const changeWorldRoute = (action: "pause" | "resume" | "close", summary: string) =>
  createRoute({
    method: "post",
    path: `/commons/v0/worlds/{worldId}/${action}`,
    summary,
    security: [{ grant: [] }],
    request: { params: worldParams },
    responses: worldReply,
  });

const moveClockRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/clock",
  summary: "Move a simulated world's clock forward. What came due on the way happens, in order",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    body: {
      required: true,
      content: {
        "application/json": {
          // A moment with its offset, such as 2027-03-01T09:00:00Z.
          schema: z.object({ to: z.iso.datetime({ offset: true }) }),
        },
      },
    },
  },
  responses: worldReply,
});

const makeJoinLinkRoute = createRoute({
  method: "post",
  path: "/commons/v0/join-links",
  summary: "Make one address that fills a group of worlds",
  security: [{ grant: [] }],
  request: { body: { required: true, content: { "application/json": { schema: NewJoinLink } } } },
  responses: {
    200: { description: "The link", content: { "application/json": { schema: JoinLink } } },
    ...refusals,
  },
});

const seatReply = {
  200: { description: "The seat", content: { "application/json": { schema: Seat } } },
  ...refusals,
};
const seatParams = z.object({ seatId: z.string() });

const makeSeatRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/seats",
  summary: "Put a member account in a world, for something outside Truman to act as",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    body: { required: true, content: { "application/json": { schema: NewSeat } } },
  },
  responses: seatReply,
});

const changeSeatRoute = (action: "pause" | "resume", summary: string) =>
  createRoute({
    method: "post",
    path: `/commons/v0/seats/{seatId}/${action}`,
    summary,
    security: [{ grant: [] }],
    request: { params: seatParams },
    responses: seatReply,
  });

const removeSeatRoute = createRoute({
  method: "delete",
  path: "/commons/v0/seats/{seatId}",
  summary: "Remove a seat for good. What it wrote stays",
  security: [{ grant: [] }],
  request: { params: seatParams },
  responses: seatReply,
});

const voteParams = z.object({ worldId: z.string(), voteId: z.string() });
const voteReply = {
  200: { description: "The vote", content: { "application/json": { schema: Vote } } },
  ...refusals,
};

const documentRoute = createRoute({
  method: "post",
  path: "/commons/v0/seats/{seatId}/document",
  summary: "Put a document on a seat, such as its mandate, replacing any there",
  security: [{ grant: [] }],
  request: {
    params: seatParams,
    body: { required: true, content: { "application/json": { schema: SeatDocument } } },
  },
  responses: seatReply,
});

const openVoteRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/votes",
  summary: "Open a vote for a world's people",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    body: { required: true, content: { "application/json": { schema: NewVote } } },
  },
  responses: voteReply,
});

const readVoteRoute = createRoute({
  method: "get",
  path: "/commons/v0/worlds/{worldId}/votes/{voteId}",
  summary: "A vote, with its state and each member's latest choice counted",
  security: [{ grant: [] }],
  request: { params: voteParams },
  responses: voteReply,
});

const closeVoteRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/votes/{voteId}/close",
  summary: "Close a vote before its time",
  security: [{ grant: [] }],
  request: { params: voteParams },
  responses: voteReply,
});

const motionsRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/motions",
  summary: "Say what a world's members may raise, replacing what was there",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    body: { required: true, content: { "application/json": { schema: Motions } } },
  },
  responses: {
    200: { description: "The motions", content: { "application/json": { schema: Motions } } },
    ...refusals,
  },
});

const placeRoute = createRoute({
  method: "post",
  path: "/commons/v0/seats/{seatId}/placed",
  summary: "Have something written under a seat's name at a set time, as the study's own act",
  security: [{ grant: [] }],
  request: {
    params: seatParams,
    body: { required: true, content: { "application/json": { schema: Placed } } },
  },
  responses: {
    200: { description: "Placed", content: { "application/json": { schema: Placed } } },
    ...refusals,
  },
});

const scheduleRoute = createRoute({
  method: "post",
  path: "/commons/v0/worlds/{worldId}/scheduled",
  summary: "Say which watched items of the study's script run in a world, and when",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    body: { required: true, content: { "application/json": { schema: Scheduled } } },
  },
  responses: {
    200: { description: "Scheduled", content: { "application/json": { schema: Scheduled } } },
    ...refusals,
  },
});

const catalogRoute = createRoute({
  method: "get",
  path: "/commons/v0/seats/{seatId}/catalog",
  summary: "What a seat can do and see, each with its common class and a schema for its input",
  security: [{ grant: [] }],
  request: { params: seatParams },
  responses: {
    200: {
      description: "The actions",
      content: { "application/json": { schema: z.array(CatalogAction) } },
    },
    ...refusals,
  },
});

const actRoute = createRoute({
  method: "post",
  path: "/commons/v0/seats/{seatId}/act",
  summary: "Do one thing as a seat. The same clientId sent again isn't done again",
  security: [{ grant: [] }],
  request: {
    params: seatParams,
    body: { required: true, content: { "application/json": { schema: ActRequest } } },
  },
  responses: {
    200: { description: "Done", content: { "application/json": { schema: ActResult } } },
    ...refusals,
  },
});

const lookRoute = createRoute({
  method: "post",
  path: "/commons/v0/seats/{seatId}/look",
  summary: "See what a seat's member would see. Leaves no trace",
  security: [{ grant: [] }],
  request: {
    params: seatParams,
    body: { required: true, content: { "application/json": { schema: LookRequest } } },
  },
  responses: {
    200: { description: "What's there", content: { "application/json": { schema: LookResult } } },
    ...refusals,
  },
});

const recordRoute = createRoute({
  method: "get",
  path: "/commons/v0/worlds/{worldId}/record",
  summary: "What happened in a world, oldest first, after a cursor",
  security: [{ grant: [] }],
  request: {
    params: worldParams,
    query: z.object({
      /** The `next` of the last page read. Leave out to start from the beginning. */
      after: z.string().regex(/^\d+$/).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }),
  },
  responses: {
    200: {
      description: "A page of events",
      content: { "application/json": { schema: RecordPage } },
    },
    ...refusals,
  },
});

// The same words whether it never existed, was removed, or is another study's, so a caller can't
// tell which.
const NO_SUCH_SEAT = "There's no such seat.";

const NO_SUCH_WORLD = "There's no such world.";

export function createCommonsRoutes(
  {
    db,
    clock = realClock,
    hosted = false,
    simulation = false,
    writer = null,
    participantAppUrl = "http://localhost:5180",
    participantDomains,
    participantDomainDefault,
  }: ParticipantRouteDependencies,
  /** The API itself, for acting as a seat through the routes participants use. */
  site: Site,
) {
  const app = new OpenAPIHono<CommonsEnv>({
    // A body or address that doesn't fit is refused in the contract's words.
    defaultHook: (result, c) =>
      result.success
        ? undefined
        : refuse(
            c,
            422,
            "invalid",
            result.error.issues
              .map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "))
              .join("; "),
          ),
  });
  const allow = createRateLimiter(db, { name: "commons", max: CALLS_PER_MINUTE, windowMs: 60_000 });

  // Every route needs a grant, checked before anything but the size of the request.
  const needsGrant: MiddlewareHandler<CommonsEnv> = async (c, next) => {
    const now = clock();
    const grant = await grantFromRequest(c, db, now, hosted);
    if (!grant) {
      return refuse(c, 401, "no-grant", "This needs a commons grant that works.");
    }
    // A simulated line makes far more calls than this in a minute, so a copy doesn't count them.
    // On the API's clock, which a test moves, so a minute doesn't end partway through one.
    if (!simulation && !(await allow(grant.id, now))) {
      return refuse(
        c,
        429,
        "too-many-calls",
        "Too many calls in a minute. Wait a little and try again.",
      );
    }
    c.set("grant", grant);
    await next();
  };
  app.use("/commons/v0/*", needsGrant);

  app.openapi(aboutRoute, async (c) =>
    c.json(
      {
        contract: COMMONS_CONTRACT,
        platform: "truman3",
        doors: {
          worlds: true,
          seats: true,
          record: true,
          clock: simulation,
          civic: await civicOpenForStudy(db, c.get("grant").studyId),
          scheduled: await doorOpenForStudy(db, c.get("grant").studyId),
        },
      },
      200,
    ),
  );

  app.openapi(makeWorldRoute, async (c) => {
    const made = await makeWorld(db, c.get("grant"), c.req.valid("json"), { simulation });
    if ("problem" in made) {
      return made.wrongStudy
        ? refuse(c, 403, "wrong-study", made.problem)
        : refuse(c, 422, "invalid", made.problem);
    }
    return c.json(await describeWorld(db, made.world, clock()), 200);
  });

  app.openapi(readWorldRoute, async (c) => {
    const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    return c.json(await describeWorld(db, world, clock()), 200);
  });

  /**
   * Before a world or a seat in it changes, what came due is settled, as it stands then (ADR 120).
   * Before a pause or a close, what came due is written. Before a resume, the pause is still set, so
   * what came due during it is marked never to be, and anything else due is written, even if
   * nothing caught up during the pause.
   */
  async function settleWatched(worldId: string, now: Date) {
    await writeDueItems(db, worldId, now);
  }

  /**
   * Changes a world, or a seat in it, with the world as it stands. A simulated world's changes
   * wait their turn behind a move of its clock or a seat acting (ADR 116), so they're made at the
   * time the world has got to, and a move never passes a change it didn't see.
   */
  function asItStands<T>(world: MadeWorldRow, change: (world: MadeWorldRow) => Promise<T>) {
    if (!world.simulated) {
      return change(world);
    }
    return inTurn(world.id, async () => {
      const [current] = await db.select().from(schema.worlds).where(eq(schema.worlds.id, world.id));
      return change(current && isMade(current) ? current : world);
    });
  }

  for (const [action, summary] of [
    ["pause", "Stop everyone in a world from acting, until it's resumed. Its time keeps running"],
    ["resume", "Let a paused world carry on"],
    ["close", "Close a world for good, before its closing time"],
  ] as const) {
    app.openapi(changeWorldRoute(action, summary), async (c) => {
      const found = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
      if (!found) {
        return refuse(c, 404, "not-found", NO_SUCH_WORLD);
      }
      const changed = await asItStands(found, async (world) => {
        const now = timeIn(world, clock());
        await settleWatched(world.id, now);
        return changeWorld(db, world, action, now);
      });
      if (changed === "closed") {
        return refuse(c, 409, "world-closed", "This world has closed, and can't be opened again.");
      }
      return c.json(await describeWorld(db, changed, clock()), 200);
    });
  }

  // Only a simulation copy has a clock to move (ADR 116). Anywhere else there's no such route.
  if (simulation) {
    app.openapi(moveClockRoute, async (c) => {
      const moved = await moveClock(
        db,
        c.get("grant"),
        c.req.valid("param").worldId,
        new Date(c.req.valid("json").to),
        { writer },
      );
      if (moved === "not-found") {
        return refuse(c, 404, "not-found", NO_SUCH_WORLD);
      }
      if (moved === "not-simulated") {
        return refuse(
          c,
          409,
          "not-simulated",
          "This world isn't simulated, so it's on the real time, which can't be moved.",
        );
      }
      if (moved === "backwards") {
        return refuse(c, 409, "clock-backwards", "A world's clock only goes forward.");
      }
      return c.json(await describeWorld(db, moved, clock()), 200);
    });
  }

  app.openapi(makeSeatRoute, async (c) => {
    const grant = c.get("grant");
    const world = await findMadeWorld(db, grant, c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    const made = await asItStands(world, (current) =>
      makeSeat(db, grant, current, c.req.valid("json"), timeIn(current, clock())),
    );
    if ("problem" in made) {
      return made.closed
        ? refuse(c, 409, "world-closed", made.problem)
        : refuse(c, 422, "invalid", made.problem);
    }
    return c.json(await describeSeat(db, made.seat), 200);
  });

  const seatChange = (action: "pause" | "resume" | "remove") => async (c: SeatContext) => {
    const seat = await findSeat(db, c.get("grant"), c.req.param("seatId"));
    if (!seat) {
      return refuse(c, 404, "not-found", NO_SUCH_SEAT);
    }
    if (seat === "removed") {
      return refuse(c, 404, "not-found", NO_SUCH_SEAT);
    }
    const world = await findMadeWorld(db, c.get("grant"), seat.worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_SEAT);
    }
    const changed = await asItStands(world, async (current) => {
      const now = timeIn(current, clock());
      await settleWatched(current.id, now);
      return changeSeat(db, seat, action, now);
    });
    return c.json(await describeSeat(db, changed), 200);
  };
  app.openapi(
    changeSeatRoute("pause", "Stop a seat acting, until it's resumed"),
    seatChange("pause"),
  );
  app.openapi(changeSeatRoute("resume", "Let a paused seat act again"), seatChange("resume"));
  app.openapi(removeSeatRoute, seatChange("remove"));

  app.openapi(documentRoute, async (c) => {
    const grant = c.get("grant");
    const seat = await findSeat(db, grant, c.req.valid("param").seatId);
    const world = seat && seat !== "removed" ? await findMadeWorld(db, grant, seat.worldId) : null;
    if (!seat || seat === "removed" || !world) {
      return refuse(c, 404, "not-found", NO_SUCH_SEAT);
    }
    const refused = await setDocument(db, world, seat.id, c.req.valid("json"));
    if (refused) {
      return refuse(c, 422, "invalid", refused.problem);
    }
    const found = await findSeat(db, grant, seat.id);
    return c.json(await describeSeat(db, found && found !== "removed" ? found : seat), 200);
  });

  app.openapi(openVoteRoute, async (c) => {
    const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    const opened = await asItStands(world, (current) =>
      openVote(db, current, c.req.valid("json"), timeIn(current, clock())),
    );
    if ("problem" in opened) {
      return refuse(c, 422, "invalid", opened.problem);
    }
    return c.json(opened, 200);
  });

  app.openapi(readVoteRoute, async (c) => {
    const { worldId, voteId } = c.req.valid("param");
    const world = await findMadeWorld(db, c.get("grant"), worldId);
    const vote = world ? await findVote(db, world.id, voteId) : null;
    if (!world || !vote) {
      return refuse(c, 404, "not-found", "There's no such vote.");
    }
    return c.json(await describeVote(db, vote, world, timeIn(world, clock())), 200);
  });

  app.openapi(closeVoteRoute, async (c) => {
    const { worldId, voteId } = c.req.valid("param");
    const world = await findMadeWorld(db, c.get("grant"), worldId);
    const vote = world ? await findVote(db, world.id, voteId) : null;
    if (!world || !vote) {
      return refuse(c, 404, "not-found", "There's no such vote.");
    }
    return c.json(
      await asItStands(world, (current) => closeVote(db, current, vote, timeIn(current, clock()))),
      200,
    );
  });

  app.openapi(motionsRoute, async (c) => {
    const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    const set = await setMotions(db, world, c.req.valid("json").motions);
    if ("problem" in set) {
      return refuse(c, 422, "invalid", set.problem);
    }
    return c.json(set, 200);
  });

  app.openapi(placeRoute, async (c) => {
    const grant = c.get("grant");
    const seat = await findSeat(db, grant, c.req.valid("param").seatId);
    const world = seat && seat !== "removed" ? await findMadeWorld(db, grant, seat.worldId) : null;
    if (!seat || seat === "removed" || !world) {
      return refuse(c, 404, "not-found", NO_SUCH_SEAT);
    }
    const placed = await placeItem(db, world, seat, c.req.valid("json"));
    if ("problem" in placed) {
      return refuse(c, 422, "invalid", placed.problem);
    }
    return c.json(placed, 200);
  });

  app.openapi(scheduleRoute, async (c) => {
    const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    const scheduled = await scheduleItems(db, world, c.req.valid("json").items);
    if ("problem" in scheduled) {
      return refuse(c, 422, "invalid", scheduled.problem);
    }
    return c.json(scheduled, 200);
  });

  /** A seat ready to act or look, with its catalog, or the refusal to send. */
  async function ready(c: Context<CommonsEnv>, seatId: string) {
    const grant = c.get("grant");
    const seat = await findSeat(db, grant, seatId);
    if (!seat) {
      return { refusal: refuse(c, 404, "not-found", NO_SUCH_SEAT) };
    }
    if (seat === "removed") {
      return { refusal: refuse(c, 404, "not-found", NO_SUCH_SEAT) };
    }
    const world = await findMadeWorld(db, grant, seat.worldId);
    const context = await loadSeatContext(db, seat.id);
    if (!world || !context) {
      return { refusal: refuse(c, 404, "not-found", NO_SUCH_SEAT) };
    }
    return {
      seat,
      world,
      context,
      catalog: catalogFor(context.settings, context.conditionKey, context.seat?.kind),
    };
  }

  app.openapi(catalogRoute, async (c) => {
    const found = await ready(c, c.req.valid("param").seatId);
    if ("refusal" in found) {
      return found.refusal;
    }
    return c.json(
      found.catalog.map((entry) => ({
        name: entry.name,
        kind: entry.kind,
        class: entry.class,
        description: entry.description,
        input: z.toJSONSchema(entry.input) as Record<string, unknown>,
      })),
      200,
    );
  });

  for (const kind of ["act", "look"] as const) {
    app.openapi(kind === "act" ? actRoute : lookRoute, async (c) => {
      const first = await ready(c, c.req.valid("param").seatId);
      if ("refusal" in first) {
        return first.refusal;
      }
      const asked = c.req.valid("json") as z.infer<typeof ActRequest> | z.infer<typeof LookRequest>;
      const answer = async (found: typeof first) => {
        const { world } = found;
        const now = timeIn(world, clock());
        // An action that already happened is answered as it was the first time, whatever has been
        // paused or closed since. The caller is asking what happened, not to do it again.
        if (kind === "act" && "clientId" in asked) {
          const before = await alreadyDone(db, found.context, found.seat, asked.clientId);
          if (before) {
            return c.json(before, 200);
          }
        }
        const stopped = await whyNot(db, world, found.seat, now);
        if (stopped) {
          return refuse(c, stopped.status, stopped.error, stopped.message);
        }
        const entry = found.catalog.find(
          (candidate) => candidate.name === asked.action && candidate.kind === kind,
        );
        if (!entry) {
          return refuse(
            c,
            422,
            "unknown-action",
            `This seat has no ${kind === "act" ? "action" : "look"} called "${asked.action}". Its catalog lists what it has.`,
          );
        }
        const input = entry.input.safeParse(asked.input);
        if (!input.success) {
          return refuse(
            c,
            422,
            "invalid",
            input.error.issues
              .map((issue) => [issue.path.join("."), issue.message].filter(Boolean).join(": "))
              .join("; "),
          );
        }
        const go = () =>
          kind === "act" && "clientId" in asked
            ? act({ db, site }, found.context, found.seat, entry, input.data, asked.clientId, now)
            : look({ db, site }, found.context, found.seat, entry, input.data);
        // In a simulated world, the routes a seat acts through see the world's time as the clock.
        const done = await (world.simulated ? atWorldTime(now, go) : go());

        if ("error" in done) {
          return refuse(c, done.status, done.error, done.message);
        }
        return c.json(done, 200);
      };
      // In a simulated world one thing happens at a time, so a seat never acts or looks across a
      // move of the clock. It takes its turn first, and then the world and the seat as they are
      // by then: the world's time may have moved, and either may have been paused.
      // Looking takes a turn too: loading a feed decides the beats that have come due, as a move
      // does, and the two at once could decide a reply before the post it replies to.
      if (first.world.simulated) {
        return inTurn(first.world.id, async () => {
          const found = await ready(c, c.req.valid("param").seatId);
          return "refusal" in found ? found.refusal : answer(found);
        });
      }
      return answer(first);
    });
  }

  app.openapi(recordRoute, async (c) => {
    const world = await findMadeWorld(db, c.get("grant"), c.req.valid("param").worldId);
    if (!world) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    const { after, limit } = c.req.valid("query");
    return c.json(
      await readRecord(db, world.id, {
        after: Number(after ?? 0),
        limit,
        now: timeIn(world, clock()),
      }),
      200,
    );
  });

  app.openapi(makeJoinLinkRoute, async (c) => {
    const grant = c.get("grant");
    const link = await makeJoinLink(db, grant, c.req.valid("json"));
    if (!link) {
      return refuse(c, 404, "not-found", NO_SUCH_WORLD);
    }
    if ("problem" in link) {
      return refuse(c, 422, "invalid", link.problem);
    }
    const [study] = await db
      .select({ domain: schema.studies.participantDomain })
      .from(schema.studies)
      .where(eq(schema.studies.id, grant.studyId));
    const base = studyAddress(study?.domain ?? null, {
      participantAppUrl,
      ...(participantDomains ? { participantDomains } : {}),
      participantDomainDefault,
    }).replace(/\/$/, "");
    return c.json({ id: link.id, url: `${base}/join/${grant.studySlug}?w=${link.code}` }, 200);
  });

  return app;
}
