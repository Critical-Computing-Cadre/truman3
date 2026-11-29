import type { MiddlewareHandler } from "hono";
import type { ParticipantRouteDependencies } from "./routes.ts";
import { type ParticipantContext, participantFromRequest, realClock } from "./session.ts";

/**
 * What stops people in a world made on request (ADR 110): it's paused for a while, or it has
 * closed. Worlds that weren't made on request are never either.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

type WorldTimes = Pick<
  ParticipantContext,
  "worldPausedAt" | "worldClosesAt" | "worldClosedAt" | "worldStartedAt" | "settings"
>;

/** Why this person can't act right now, or null. */
export function worldStop(context: WorldTimes, now: Date): "paused" | "closed" | null {
  if (context.worldClosedAt || (context.worldClosesAt && now >= context.worldClosesAt)) {
    return "closed";
  }
  return context.worldPausedAt ? "paused" : null;
}

/**
 * How far into the study someone is, for the flow. A closed world counts as the study's whole
 * length, so the site ends for them as it does when its days run out, and they get what's after.
 */
export function flowElapsedMs(context: WorldTimes, now: Date): number {
  const elapsedMs = now.getTime() - context.worldStartedAt.getTime();
  return worldStop(context, now) === "closed"
    ? Math.max(elapsedMs, context.settings.length.days * DAY_MS)
    : elapsedMs;
}

/**
 * What isn't the site itself: entering, the flow's own steps, a phone's push settings, what the
 * browser reports, and other apps. A profile is part of the site, so it isn't here.
 */
const NOT_THE_SITE =
  /^\/(api\/)?(me\/flow\/|me\/push$|events$|studies\/|admin\/|commons\/|pilot-session$)/;

/**
 * Refuses anything that changes the site from someone whose world is paused or closed. Reading
 * still works, so a page that's open doesn't break.
 */
export function worldGate({
  db,
  clock = realClock,
}: ParticipantRouteDependencies): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD" || NOT_THE_SITE.test(c.req.path)) {
      return next();
    }
    const now = clock();
    const context = await participantFromRequest(c, db, now);
    const stop = context ? worldStop(context, now) : null;
    if (stop === "paused") {
      return c.json({ error: "This site is paused for a moment. Please come back soon." }, 409);
    }
    if (stop === "closed") {
      return c.json({ error: "This site has closed." }, 409);
    }
    return next();
  };
}
