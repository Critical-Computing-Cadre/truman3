import { createHash, randomBytes } from "node:crypto";
import { type SeatKind, type StudySettings, studySettingsSchema } from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { and, desc, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";

/** A neutral name, since participant-facing details shouldn't reveal this is a study. */
export const SESSION_COOKIE = "session";

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Everything about a signed-in participant that handling a request needs. */
export interface ParticipantContext {
  /** Null for a seat, which acts in a world without being a participant (ADR 111). */
  participantId: string | null;
  /**
   * Their recruitment ID. Never send this to the browser, except inside an exit link. Where their
   * lab has its own key it's sealed, and has to be opened first (ADR 82).
   */
  externalId: string;
  studyVersionId: string;
  worldId: string;
  actorId: string;
  /** Their current condition, which can change in adaptive designs. */
  conditionId: string;
  conditionKey: string;
  worldStartedAt: Date;
  /** Whether others share their world (ADR 67), or it's theirs alone. */
  worldMode: "solo" | "shared";
  flowPosition: number;
  /** The world's random seed. */
  seed: number;
  /** A made world's named values (ADR 110). Empty for any other world. */
  worldValues: Record<string, string>;
  /** Set while a made world is paused, when it closes, and if it was closed early. */
  worldPausedAt: Date | null;
  worldClosesAt: Date | null;
  worldClosedAt: Date | null;
  settings: StudySettings;
  /** Whether the world is a simulated one, on a clock its caller moves (ADR 116). */
  worldSimulated?: boolean;
  /** Set when this is a seat acting, not a participant (ADR 111). */
  seat?: { id: string; kind: SeatKind };
}

/** The context of someone who is a participant, which a seat isn't. */
export type PersonContext = ParticipantContext & { participantId: string };

export const isPerson = (context: ParticipantContext): context is PersonContext =>
  context.participantId !== null;

/**
 * Matches the events this one is the participant of. A seat has no participant, so its own are
 * the ones with none that its actor did.
 */
export const theirEvents = (context: ParticipantContext) =>
  context.participantId
    ? eq(schema.events.participantId, context.participantId)
    : and(isNull(schema.events.participantId), eq(schema.events.actorId, context.actorId));

/** The real time, which is what participants' clock is outside scenario tests. */
export const realClock = () => new Date();

/** Finds who a session token belongs to. Returns null if it's unknown, expired, or they're out. */
export async function loadParticipantContext(
  db: Database,
  token: string,
  now: Date,
): Promise<ParticipantContext | null> {
  const [row] = await db
    .select({
      participantId: schema.sessions.participantId,
      externalId: sql<string>`coalesce(${schema.participants.externalIdSealed}, ${schema.participants.externalId})`,
      worldId: schema.worldMemberships.worldId,
      actorId: schema.worldMemberships.actorId,
      studyVersionId: schema.worlds.studyVersionId,
      worldStartedAt: schema.worlds.startedAt,
      worldMode: schema.worlds.mode,
      seed: schema.worlds.seed,
      worldValues: schema.worlds.values,
      worldPausedAt: schema.worlds.pausedAt,
      worldClosesAt: schema.worlds.closesAt,
      worldClosedAt: schema.worlds.closedAt,
      flowPosition: schema.participants.flowPosition,
      settings: schema.studyVersions.settings,
    })
    .from(schema.sessions)
    .innerJoin(
      schema.worldMemberships,
      and(
        eq(schema.worldMemberships.participantId, schema.sessions.participantId),
        isNull(schema.worldMemberships.leftAt),
      ),
    )
    .innerJoin(schema.worlds, eq(schema.worlds.id, schema.worldMemberships.worldId))
    .innerJoin(schema.studyVersions, eq(schema.studyVersions.id, schema.worlds.studyVersionId))
    .innerJoin(schema.participants, eq(schema.participants.id, schema.sessions.participantId))
    .innerJoin(schema.studies, eq(schema.studies.id, schema.participants.studyId))
    .leftJoin(schema.teams, eq(schema.teams.id, schema.studies.teamId))
    .where(
      and(
        eq(schema.sessions.tokenHash, hashSessionToken(token)),
        gt(schema.sessions.expiresAt, now),
        eq(schema.participants.status, "active"),
        // A suspended team's studies stop at once, for everyone in them (ADR 70).
        or(isNull(schema.teams.status), ne(schema.teams.status, "suspended")),
      ),
    )
    .limit(1);
  if (!row) {
    return null;
  }

  const [assignment] = await db
    .select({ conditionId: schema.assignments.conditionId, conditionKey: schema.conditions.key })
    .from(schema.assignments)
    .innerJoin(schema.conditions, eq(schema.conditions.id, schema.assignments.conditionId))
    .where(eq(schema.assignments.participantId, row.participantId))
    .orderBy(desc(schema.assignments.id))
    .limit(1);
  if (!assignment) {
    return null;
  }

  return {
    ...row,
    ...assignment,
    worldMode: row.worldMode as ParticipantContext["worldMode"],
    settings: studySettingsSchema.parse(row.settings),
  };
}

/**
 * How a request made inside the server says it's for a seat (ADR 111). The key is a symbol that
 * only this module makes, so nothing arriving over HTTP, in a header, a cookie, a body, or an
 * address, can name a seat. Only the commons routes, which check the grant first, pass it.
 */
const SEAT = Symbol("seat");
export const seatEnv = (seatId: string) => ({ [SEAT]: seatId });
const seatNamedIn = (c: Context): string | undefined =>
  (c.env as Record<symbol, string | undefined> | undefined)?.[SEAT];

/**
 * What the routes participants use need to act for a seat: its world, the world's condition, and
 * a place in the flow at the site itself. Null if it's been removed. It has no participant.
 */
export async function loadSeatContext(
  db: Database,
  seatId: string,
): Promise<ParticipantContext | null> {
  const [row] = await db
    .select({
      seatKind: schema.seats.kind,
      worldId: schema.seats.worldId,
      actorId: schema.seats.actorId,
      studyVersionId: schema.worlds.studyVersionId,
      worldStartedAt: schema.worlds.startedAt,
      worldMode: schema.worlds.mode,
      seed: schema.worlds.seed,
      worldValues: schema.worlds.values,
      worldPausedAt: schema.worlds.pausedAt,
      worldClosesAt: schema.worlds.closesAt,
      worldClosedAt: schema.worlds.closedAt,
      worldSimulated: schema.worlds.simulated,
      conditionId: schema.conditions.id,
      conditionKey: schema.conditions.key,
      settings: schema.studyVersions.settings,
    })
    .from(schema.seats)
    .innerJoin(schema.worlds, eq(schema.worlds.id, schema.seats.worldId))
    .innerJoin(schema.conditions, eq(schema.conditions.id, schema.worlds.conditionId))
    .innerJoin(schema.studyVersions, eq(schema.studyVersions.id, schema.worlds.studyVersionId))
    .where(and(eq(schema.seats.id, seatId), isNull(schema.seats.removedAt)));
  if (!row) {
    return null;
  }
  const { seatKind, ...rest } = row;
  const settings = studySettingsSchema.parse(row.settings);
  return {
    ...rest,
    participantId: null,
    externalId: "",
    worldMode: row.worldMode as ParticipantContext["worldMode"],
    // Where the site itself is, since a seat never goes through consent or making an account.
    flowPosition: Math.max(
      0,
      settings.flow.findIndex(({ step }) => step === "feed"),
    ),
    settings,
    seat: { id: seatId, kind: seatKind as SeatKind },
  };
}

/** Who is acting when nobody is: an ID no actor has. */
export const NO_ONE = "00000000-0000-0000-0000-000000000000";

/** Whether this is a world's own context, with no participant and no seat acting. */
export const isNobody = (context: ParticipantContext) => context.actorId === NO_ONE;

/**
 * A made world's context with nobody acting in it, for what the world does by itself: the cast's
 * beats coming due when a simulated world's clock is moved (ADR 116). It's in the world's
 * condition, and it's no participant and no seat. Null if the world isn't one made on request.
 */
export async function loadNobodyContext(
  db: Database,
  worldId: string,
): Promise<ParticipantContext | null> {
  const [row] = await db
    .select({
      worldId: schema.worlds.id,
      studyVersionId: schema.worlds.studyVersionId,
      worldStartedAt: schema.worlds.startedAt,
      worldMode: schema.worlds.mode,
      seed: schema.worlds.seed,
      worldValues: schema.worlds.values,
      worldPausedAt: schema.worlds.pausedAt,
      worldClosesAt: schema.worlds.closesAt,
      worldClosedAt: schema.worlds.closedAt,
      worldSimulated: schema.worlds.simulated,
      conditionId: schema.conditions.id,
      conditionKey: schema.conditions.key,
      settings: schema.studyVersions.settings,
    })
    .from(schema.worlds)
    .innerJoin(schema.conditions, eq(schema.conditions.id, schema.worlds.conditionId))
    .innerJoin(schema.studyVersions, eq(schema.studyVersions.id, schema.worlds.studyVersionId))
    .where(eq(schema.worlds.id, worldId));
  if (!row) {
    return null;
  }
  const settings = studySettingsSchema.parse(row.settings);
  return {
    ...row,
    participantId: null,
    externalId: "",
    actorId: NO_ONE,
    worldMode: row.worldMode as ParticipantContext["worldMode"],
    flowPosition: Math.max(
      0,
      settings.flow.findIndex(({ step }) => step === "feed"),
    ),
    settings,
  };
}

/** The signed-in participant for a request, or null. */
export async function participantFromRequest(
  c: Context,
  db: Database,
  now: Date,
): Promise<ParticipantContext | null> {
  const seatId = seatNamedIn(c);
  if (seatId) {
    return loadSeatContext(db, seatId);
  }
  const token = getCookie(c, SESSION_COOKIE);
  return token ? loadParticipantContext(db, token, now) : null;
}

/** The signed-in participant for a request, for what only a participant does. Never a seat. */
export async function personFromRequest(
  c: Context,
  db: Database,
  now: Date,
): Promise<PersonContext | null> {
  const context = await participantFromRequest(c, db, now);
  return context && isPerson(context) ? context : null;
}

/**
 * Someone's context from their world rather than their session, for what a researcher does in it,
 * such as approving a beat. Null if nobody is in that world now.
 */
export async function loadWorldContext(
  db: Database,
  worldId: string,
  /** In a shared world, whose context: one of its participants, by their actor. */
  actorId?: string | null,
): Promise<ParticipantContext | null> {
  const [row] = await db
    .select({
      participantId: schema.worldMemberships.participantId,
      externalId: sql<string>`coalesce(${schema.participants.externalIdSealed}, ${schema.participants.externalId})`,
      worldId: schema.worldMemberships.worldId,
      actorId: schema.worldMemberships.actorId,
      studyVersionId: schema.worlds.studyVersionId,
      worldStartedAt: schema.worlds.startedAt,
      worldMode: schema.worlds.mode,
      seed: schema.worlds.seed,
      worldValues: schema.worlds.values,
      worldPausedAt: schema.worlds.pausedAt,
      worldClosesAt: schema.worlds.closesAt,
      worldClosedAt: schema.worlds.closedAt,
      flowPosition: schema.participants.flowPosition,
      settings: schema.studyVersions.settings,
    })
    .from(schema.worldMemberships)
    .innerJoin(schema.worlds, eq(schema.worlds.id, schema.worldMemberships.worldId))
    .innerJoin(schema.studyVersions, eq(schema.studyVersions.id, schema.worlds.studyVersionId))
    .innerJoin(
      schema.participants,
      eq(schema.participants.id, schema.worldMemberships.participantId),
    )
    .where(
      and(
        eq(schema.worldMemberships.worldId, worldId),
        isNull(schema.worldMemberships.leftAt),
        actorId ? eq(schema.worldMemberships.actorId, actorId) : undefined,
      ),
    )
    .limit(1);
  if (!row) {
    return null;
  }
  const [assignment] = await db
    .select({ conditionId: schema.assignments.conditionId, conditionKey: schema.conditions.key })
    .from(schema.assignments)
    .innerJoin(schema.conditions, eq(schema.conditions.id, schema.assignments.conditionId))
    .where(eq(schema.assignments.participantId, row.participantId))
    .orderBy(desc(schema.assignments.id))
    .limit(1);
  return assignment
    ? {
        ...row,
        ...assignment,
        worldMode: row.worldMode as ParticipantContext["worldMode"],
        settings: studySettingsSchema.parse(row.settings),
      }
    : null;
}
