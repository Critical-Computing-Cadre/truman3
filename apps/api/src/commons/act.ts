import { createHash } from "node:crypto";
import { type RefusalCode, worldState } from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { and, eq, inArray, isNull, or } from "drizzle-orm";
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
  status: 404 | 409 | 422;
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

/**
 * What the site said no with, as a refusal. Something not found or malformed is the input's fault.
 * The site failing isn't a refusal at all: that's thrown, so the caller gets a 500 and tries again
 * rather than taking it as final.
 */
export function refusedBySite(status: number, result: Record<string, unknown>): Refused {
  const said = typeof result.error === "string" ? result.error : null;
  if (status >= 500) {
    throw new Error(`The site failed while a seat was acting (${status}).`);
  }
  // The site no longer knows the seat: it was removed between the check and the call.
  if (status === 401) {
    return { status: 404, error: "not-found", message: "That seat has been removed." };
  }
  if (status === 409 && result.code === "vote-closed") {
    return { status: 409, error: "vote-closed", message: said ?? "This vote has closed." };
  }
  return status === 400 || status === 404 || status === 422
    ? { status: 422, error: "invalid", message: said ?? "That input doesn't fit." }
    : { status: 409, error: "rule", message: said ?? "The site didn't allow that." };
}

/**
 * What an action's event says it did: the ID of what it made, if it made something. Worked out
 * from the event, so the first answer and every repeat's are the same.
 */
const resultOf = (event: { type: string; targetContentId: string | null }) =>
  event.type === "content.created" && event.targetContentId
    ? { id: event.targetContentId }
    : { ok: true as const };

/** The event an action with this client ID already made, if it did. */
async function eventFor(db: Database, context: ParticipantContext, id: string) {
  const [event] = await db
    .select({
      id: schema.events.id,
      type: schema.events.type,
      targetContentId: schema.events.targetContentId,
    })
    .from(schema.events)
    .where(and(eq(schema.events.worldId, context.worldId), eq(schema.events.clientEventId, id)));
  return event ?? null;
}

/** What this seat's action with this client ID answered the first time, or null if it's new. */
export async function alreadyDone(
  db: Database,
  context: ParticipantContext,
  seat: SeatRow,
  clientId: string,
): Promise<{ eventId: string; result: unknown } | null> {
  const event = await eventFor(db, context, clientEventId(seat.id, clientId));
  return event ? { eventId: String(event.id), result: resultOf(event) } : null;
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
  const event = await eventFor(db, context, id);
  if (!event) {
    // The site answered without recording it: a rule asked "are you sure?", which a seat can't answer.
    const confirm = result.confirm as { message?: string } | undefined;
    return {
      status: 409,
      error: "rule",
      message: confirm?.message ?? "A rule on this site stopped that.",
    };
  }
  return { eventId: String(event.id), result: resultOf(event) };
}

/** Every object in what the site answered that names someone by username. */
function named(value: unknown, found: { username: string }[] = []): { username: string }[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      named(item, found);
    }
  } else if (value && typeof value === "object") {
    if (typeof (value as { username?: unknown }).username === "string") {
      found.push(value as { username: string });
    }
    for (const inner of Object.values(value)) {
      named(inner, found);
    }
  }
  return found;
}

/**
 * Puts each member's pseudonym beside their username, wherever what a seat sees names one. It's
 * the pseudonym the world's record uses, so an author in a feed can be tied to an event there. A
 * participant's is their participant ID, and anyone else's is their actor's ID.
 */
async function addPseudonyms(db: Database, context: ParticipantContext, result: unknown) {
  const people = named(result);
  if (people.length === 0) {
    return;
  }
  const actors = await db
    .select({
      username: schema.actors.username,
      id: schema.actors.id,
      participantId: schema.actors.participantId,
    })
    .from(schema.actors)
    .where(
      and(
        eq(schema.actors.studyVersionId, context.studyVersionId),
        or(isNull(schema.actors.worldId), eq(schema.actors.worldId, context.worldId)),
        inArray(schema.actors.username, [...new Set(people.map(({ username }) => username))]),
      ),
    );
  const pseudonyms = new Map(
    actors.map(({ username, id, participantId }) => [username, participantId ?? id]),
  );
  for (const person of people) {
    const pseudonym = pseudonyms.get(person.username);
    if (pseudonym) {
      (person as { pseudonym?: string }).pseudonym = pseudonym;
    }
  }
}

/** Looks as a seat: what a member would be shown, with no trace left. */
export async function look(
  { db, site }: { db: Database; site: Site },
  context: ParticipantContext,
  seat: SeatRow,
  entry: CatalogEntry,
  input: unknown,
): Promise<{ result: unknown } | Refused> {
  const { status, result } = await send(
    site,
    seat.id,
    entry.request(input, { clientEventId: "", occurredAt: "" }),
  );
  if (status < 200 || status >= 300) {
    return refusedBySite(status, result);
  }
  await addPseudonyms(db, context, result);
  return { result };
}
