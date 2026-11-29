import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { About, COMMONS_CONTRACT, Refusal } from "@truman3/core";
import type { MiddlewareHandler } from "hono";
import type { ParticipantRouteDependencies } from "../participants/routes.ts";
import { realClock } from "../participants/session.ts";
import { createRateLimiter } from "../rate-limit.ts";
import { type Grant, grantFromRequest, refuse } from "./grant.ts";

/**
 * What Truman offers something outside it that holds a commons grant, under /commons/v0. The
 * routes and their shapes follow the Long Commons platform contract. ADR 110.
 */

/** How many calls one grant may make in a minute. */
const CALLS_PER_MINUTE = 600;

export type CommonsEnv = { Variables: { grant: Grant } };

const refusal = (description: string) => ({
  description,
  content: { "application/json": { schema: Refusal } },
});
/** What any route here can answer instead. */
export const refusals = {
  401: refusal("No grant, or one that's been revoked or has expired"),
  403: refusal("Not in this grant's study"),
  404: refusal("Not found"),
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

export function createCommonsRoutes({ db, clock = realClock }: ParticipantRouteDependencies) {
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
  const allow = createRateLimiter({ max: CALLS_PER_MINUTE, windowMs: 60_000 });

  // Every route needs a grant, checked before anything else is looked at.
  const needsGrant: MiddlewareHandler<CommonsEnv> = async (c, next) => {
    const grant = await grantFromRequest(c, db, clock());
    if (!grant) {
      return refuse(c, 401, "no-grant", "This needs a commons grant that works.");
    }
    if (!allow(grant.id)) {
      return refuse(c, 429, "rule", "Too many calls in a minute. Wait a little and try again.");
    }
    c.set("grant", grant);
    await next();
  };
  app.use("/commons/v0/*", needsGrant);

  app.openapi(aboutRoute, (c) =>
    c.json(
      {
        contract: COMMONS_CONTRACT,
        platform: "truman3",
        doors: {
          worlds: true,
          seats: false,
          record: false,
          clock: false,
          civic: false,
          scheduled: false,
        },
      },
      200,
    ),
  );

  return app;
}
