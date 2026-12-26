import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { healthResponseSchema } from "@truman3/core";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createCivicRoutes } from "./actions/civic.ts";
import { createQuestionRoutes } from "./actions/questions.ts";
import { createActionRoutes } from "./actions/routes.ts";
import { createAccountRoutes } from "./admin/accounts.ts";
import { createAddressRoutes } from "./admin/addresses.ts";
import { createAgentRoutes } from "./admin/agent.ts";
import { createArchiveRoutes } from "./admin/archive.ts";
import { createBundleRoutes } from "./admin/bundles.ts";
import { createChristofRoutes } from "./admin/christof.ts";
import { createCommonsAdminRoutes } from "./admin/commons.ts";
import { createCommunityRoutes } from "./admin/community.ts";
import { createDraftRoutes } from "./admin/drafts.ts";
import { createHostingRoutes } from "./admin/hosting.ts";
import { createLaunchRoutes } from "./admin/launch.ts";
import { createLibraryRoutes } from "./admin/library.ts";
import { createLiveCommunityRoutes } from "./admin/live-community.ts";
import { createMonitorRoutes } from "./admin/monitor.ts";
import { createPackRoutes } from "./admin/packs.ts";
import { createPersonaCardRoutes } from "./admin/persona-cards.ts";
import { createProlificRoutes } from "./admin/prolific.ts";
import { createRecruitingRoutes } from "./admin/recruiting.ts";
import { createRehearseRoutes } from "./admin/rehearse.ts";
import { createReminderRoutes } from "./admin/reminders.ts";
import { createAdminRoutes } from "./admin/routes.ts";
import { createScenarioRoutes } from "./admin/scenarios.ts";
import { createSheetRoutes } from "./admin/sheets.ts";
import { createSimulationRoutes } from "./admin/simulations.ts";
import { createTeamAiRoutes } from "./admin/team-ai.ts";
import { agentLimits, createTokenRoutes } from "./admin/tokens.ts";
import { limitBodies } from "./body-limits.ts";
import { createCommonsRoutes } from "./commons/routes.ts";
import { describeError } from "./errors.ts";
import { createFeedRoutes } from "./feed/routes.ts";
import { createFlowRoutes } from "./flow/routes.ts";
import { createKeyEventRoutes } from "./key-events.ts";
import { liveStream } from "./live.ts";
import { createMediaRoutes } from "./media.ts";
import {
  createParticipantRoutes,
  type ParticipantRouteDependencies,
} from "./participants/routes.ts";
import { realClock } from "./participants/session.ts";
import { worldGate } from "./participants/world-gate.ts";
import { createSearchRoutes } from "./search/routes.ts";
import { createStreamRoutes } from "./streams/routes.ts";

const readinessResponseSchema = z.object({
  status: z.enum(["ok", "unavailable"]),
});

const healthRoute = createRoute({
  method: "get",
  path: "/health",
  summary: "Whether the API process is up",
  responses: {
    200: {
      description: "The process is up",
      content: { "application/json": { schema: healthResponseSchema } },
    },
  },
});

const readinessRoute = createRoute({
  method: "get",
  path: "/health/ready",
  summary: "Whether the API can reach its database",
  responses: {
    200: {
      description: "The database is reachable",
      content: { "application/json": { schema: readinessResponseSchema } },
    },
    503: {
      description: "The database is not reachable",
      content: { "application/json": { schema: readinessResponseSchema } },
    },
  },
});

export interface AppDependencies extends ParticipantRouteDependencies {
  pingDatabase: () => Promise<void>;
  /** Logs errors in full, including what the query was given. Only for local development. */
  logFullErrors?: boolean;
}

/** Builds the API. Dependencies are passed in so tests can run without a database. */
export function createApp({
  pingDatabase,
  logFullErrors = false,
  ...participantDependencies
}: AppDependencies) {
  const app = new OpenAPIHono();

  const logError = (context: string, error: unknown) => {
    console.error(context, logFullErrors ? error : describeError(error));
  };

  app.onError((error, c) => {
    // A request the API couldn't read, such as one that isn't JSON, is the sender's mistake.
    if (error instanceof HTTPException && error.status < 500) {
      return c.json({ error: "That request couldn't be read." }, error.status);
    }
    logError(`${c.req.method} request failed:`, error);
    return c.json({ error: "Something went wrong." }, 500);
  });

  // A HEAD request is answered like a GET, without what would have been sent. That has to be closed,
  // or a live stream or a file being read from storage stays open with nobody reading it.
  app.use("*", async (c, next) => {
    await next();
    if (c.req.method === "HEAD") {
      await c.res.body?.cancel();
    }
  });

  app.openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200));

  app.openapi(readinessRoute, async (c) => {
    try {
      await pingDatabase();
      return c.json({ status: "ok" as const }, 200);
    } catch (error) {
      logError("Database readiness check failed:", error);
      return c.json({ status: "unavailable" as const }, 503);
    }
  });

  // Before every route that takes a body, since a route's body is read before the route runs.
  app.use("*", limitBodies(participantDependencies));
  app.route("/", createParticipantRoutes(participantDependencies));
  // Streams, so it isn't in the OpenAPI document.
  app.get("/live", async (c) => {
    const { live, db, clock = realClock } = participantDependencies;
    return live ? await liveStream(c, { db, live, clock }) : c.body(null, 204);
  });
  // Before the site's own routes: a paused or closed world takes no changes (ADR 110).
  app.use("*", worldGate(participantDependencies));
  app.route("/", createFeedRoutes(participantDependencies));
  app.route("/", createSearchRoutes(participantDependencies));
  app.route("/", createMediaRoutes(participantDependencies));
  app.route("/", createActionRoutes(participantDependencies));
  app.route("/", createQuestionRoutes(participantDependencies));
  app.route("/", createCivicRoutes(participantDependencies));
  app.route("/", createFlowRoutes(participantDependencies));
  app.route("/", createStreamRoutes(participantDependencies));
  // Before any admin route, so an agent can't reach what's for people only.
  app.use("/admin/*", agentLimits);
  app.route("/", createAdminRoutes(participantDependencies));
  app.route("/", createHostingRoutes(participantDependencies));
  app.route("/", createAccountRoutes(participantDependencies));
  app.route("/", createAddressRoutes(participantDependencies));
  app.route("/", createTeamAiRoutes(participantDependencies));
  app.route("/", createKeyEventRoutes(participantDependencies));
  app.route("/", createTokenRoutes(participantDependencies));
  app.route("/", createCommonsAdminRoutes(participantDependencies));
  app.route(
    "/",
    // Acting as a seat goes back through this same app, as a participant's request would.
    createCommonsRoutes(participantDependencies, (path, init, env) => app.request(path, init, env)),
  );
  // The agent calls this same API, in this process, with a token made for its run.
  app.route(
    "/",
    createAgentRoutes({
      ...participantDependencies,
      selfRequest: (path, init) => app.request(path, init),
    }),
  );
  app.route("/", createDraftRoutes(participantDependencies));
  app.route("/", createPackRoutes(participantDependencies));
  app.route("/", createSheetRoutes(participantDependencies));
  app.route("/", createMonitorRoutes(participantDependencies));
  app.route("/", createChristofRoutes(participantDependencies));
  app.route("/", createRehearseRoutes(participantDependencies));
  app.route("/", createScenarioRoutes(participantDependencies));
  app.route("/", createSimulationRoutes(participantDependencies));
  app.route("/", createArchiveRoutes(participantDependencies));
  app.route("/", createLaunchRoutes(participantDependencies));
  app.route("/", createProlificRoutes(participantDependencies));
  app.route("/", createRecruitingRoutes(participantDependencies));
  app.route("/", createCommunityRoutes(participantDependencies));
  app.route("/", createLiveCommunityRoutes(participantDependencies));
  app.route("/", createPersonaCardRoutes(participantDependencies));
  app.route("/", createReminderRoutes(participantDependencies));
  app.route("/", createBundleRoutes(participantDependencies));
  app.route("/", createLibraryRoutes(participantDependencies));

  app.doc("/openapi.json", {
    openapi: "3.0.0",
    info: { title: "Truman 3 API", version: "0.0.0" },
  });

  // Browsers call /api/..., on the same address as the app they're using. Health checks from inside
  // the network, and existing callers, use the bare paths.
  return new Hono().route("/api", app).route("/", app);
}
