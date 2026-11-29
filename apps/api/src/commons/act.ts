import { createHash } from "node:crypto";
import { type RefusalCode, worldState } from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { type ParticipantContext, seatEnv } from "../participants/session.ts";
import type { CatalogEntry, SiteRequest } from "./catalog.ts";
import type { SeatRow } from "./seats.ts";
import { type MadeWorldRow, peopleIn } from "./worlds.ts";

/**
 * Acting and looking as a seat. The action becomes the request a participant's browser would
 * send, and goes to the same routes inside the server with the seat named as the one acting. So
 * every rule a participant meets, a seat meets. ADR 111.
 */

/** The API itself, called from inside. */
export type Site = (path: string, init: RequestInit, env: object) => Response | Promise<Response>;

export interface Refused {
  status: 409 | 422;
  error: RefusalCode;
  message: string;
}

/** Why a seat can't act or look right now, or null. The world first, then the seat. */
export async function whyNot(
  db: Database,
  world: MadeWorldRow,
  seat: SeatRow,
  now: Date,
): Promise<Refused | null> {
  const state = worldState(world, await peopleIn(db, world.id), now);
  if (state === "planned") {
    return { status: 409, error: "world-not-open", message: "This world hasn't opened yet." };
  }
  if (state === "paused") {
    return { status: 409, error: "world-paused", message: "This world is paused." };
  }
  if (state === "closed") {
    return { status: 409, error: "world-closed", message: "This world has closed." };
  }
  return seat.pausedAt
    ? { status: 409, error: "seat-paused", message: "This seat is paused." }
    : null;
}

/**
 * The ID an action's event carries, from the seat and the caller's own ID for the action. The
 * same two always give the same one, which is what makes a repeat a repeat.
 */
export function clientEventId(seatId: string, clientId: string): string {
  const hex = createHash("sha256").update(`${seatId}:${clientId}`).digest("hex");
  // Shaped as a version 4 UUID, which is what the routes take.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function send(site: Site, seatId: string, request: SiteRequest) {
  let body: FormData | string | undefined;
  const headers: Record<string, string> = {};
  if (request.form) {
    const form = new FormData();
    for (const [key, value] of Object.entries(request.form)) {
      form.set(key, value);
    }
    body = form;
  } else if (request.json) {
    body = JSON.stringify(request.json);
    headers["content-type"] = "application/json";
  }
  const response = await site(
    request.path,
    { method: request.method, headers, ...(body ? { body } : {}) },
    seatEnv(seatId),
  );
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, result };
}

/** What the site said no with, as a refusal. Something not found or malformed is the input's fault. */
function refusedBySite(status: number, result: Record<string, unknown>): Refused {
  const said = typeof result.error === "string" ? result.error : null;
  return status === 400 || status === 404 || status === 422
    ? { status: 422, error: "invalid", message: said ?? "That input doesn't fit." }
    : { status: 409, error: "rule", message: said ?? "The site didn't allow that." };
}

/** Does one action as a seat. Sent again with the same client ID, it isn't done again. */
export async function act(
  { db, site }: { db: Database; site: Site },
  context: ParticipantContext,
  seat: SeatRow,
  entry: CatalogEntry,
  input: unknown,
  clientId: string,
  now: Date,
): Promise<{ eventId: string; result: unknown } | Refused> {
  const id = clientEventId(seat.id, clientId);
  const { status, result } = await send(
    site,
    seat.id,
    entry.request(input, { clientEventId: id, occurredAt: now.toISOString() }),
  );
  if (status < 200 || status >= 300) {
    return refusedBySite(status, result);
  }
  const [event] = await db
    .select({ id: schema.events.id })
    .from(schema.events)
    .where(and(eq(schema.events.worldId, context.worldId), eq(schema.events.clientEventId, id)));
  if (!event) {
    // The site answered without recording it: a rule asked "are you sure?", which a seat can't answer.
    const confirm = result.confirm as { message?: string } | undefined;
    return {
      status: 409,
      error: "rule",
      message: confirm?.message ?? "A rule on this site stopped that.",
    };
  }
  return { eventId: String(event.id), result };
}

/** Looks as a seat: what a member would be shown, with no trace left. */
export async function look(
  site: Site,
  seat: SeatRow,
  entry: CatalogEntry,
  input: unknown,
): Promise<{ result: unknown } | Refused> {
  const { status, result } = await send(
    site,
    seat.id,
    entry.request(input, { clientEventId: "", occurredAt: "" }),
  );
  return status >= 200 && status < 300 ? { result } : refusedBySite(status, result);
}
