import { type Database, schema } from "@truman3/db";
import { and, eq, inArray, ne, sql } from "drizzle-orm";

/**
 * Members are everyone in a world who isn't the cast: participants, and residents through their
 * seats (ADR 111). Their reactions are rows in `content_interactions`, one per person, thing and
 * kind, so an unvote, an unlike or a withdrawal takes one away by itself.
 */
export const MEMBER_DRIVERS = ["human", "outside"] as const;

/** Drivers whose notifications tell someone what a member did, and so never count as a reaction. */
export const MEMBER_NOTIFIER_DRIVERS = ["human", "outside", "withdrawn"] as const;

export interface MemberReaction {
  actorId: string;
  contentId: string;
  kind: "up" | "down" | "like" | "poll";
  pollOption: number | null;
}

export interface MemberReactions {
  rows: MemberReaction[];
}

/**
 * Every member's votes, likes and poll choices in a world, except `leaveOut`'s, whose own come
 * through the viewer's state. Counting is left to the caller, so it can apply bans.
 */
export async function loadMemberReactions(
  db: Database,
  worldId: string,
  leaveOut: string,
): Promise<MemberReactions> {
  const rows = await db
    .select({
      actorId: schema.contentInteractions.actorId,
      contentId: schema.contentInteractions.contentId,
      kind: schema.contentInteractions.kind,
      pollOption: schema.contentInteractions.pollOption,
    })
    .from(schema.contentInteractions)
    .innerJoin(schema.actors, eq(schema.actors.id, schema.contentInteractions.actorId))
    .where(
      and(
        eq(schema.contentInteractions.worldId, worldId),
        // Members are always actors of this world. Saying so lets Postgres read only its actors,
        // not every actor on the site (ADR 123).
        eq(schema.actors.worldId, worldId),
        inArray(schema.contentInteractions.kind, ["up", "down", "like", "poll"]),
        ne(schema.contentInteractions.actorId, leaveOut),
        inArray(schema.actors.driver, [...MEMBER_DRIVERS]),
      ),
    );
  return { rows: rows as MemberReaction[] };
}

/** Adds kept members' ups, downs and likes to counts keyed like scripted ones: `up:<content id>`. */
export function addMemberCounts(
  counts: Map<string, number>,
  reactions: MemberReactions,
  keep: (actorId: string, contentId: string) => boolean,
): void {
  for (const { actorId, contentId, kind } of reactions.rows) {
    if (kind === "poll" || !keep(actorId, contentId)) {
      continue;
    }
    const key = `${kind}:${contentId}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
}

/** Members' poll choices, by content ID: how many chose each option, by its index. */
export function memberPollCounts(
  reactions: MemberReactions,
  keep: (actorId: string, contentId: string) => boolean,
): Map<string, number[]> {
  const counts = new Map<string, number[]>();
  for (const { actorId, contentId, kind, pollOption } of reactions.rows) {
    if (kind !== "poll" || pollOption === null || !keep(actorId, contentId)) {
      continue;
    }
    const options = counts.get(contentId) ?? [];
    options[pollOption] = (options[pollOption] ?? 0) + 1;
    counts.set(contentId, options);
  }
  return counts;
}

/**
 * Members' votes on what each author wrote, by the author's actor ID: +1 for each up and -1 for each
 * down. Nobody's own vote counts toward their own karma.
 */
export async function memberKarma(db: Database, worldId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({
      authorId: schema.content.authorActorId,
      total: sql<number>`sum(case ${schema.contentInteractions.kind} when 'up' then 1 else -1 end)::int`,
    })
    .from(schema.contentInteractions)
    .innerJoin(schema.actors, eq(schema.actors.id, schema.contentInteractions.actorId))
    .innerJoin(schema.content, eq(schema.content.id, schema.contentInteractions.contentId))
    .where(
      and(
        eq(schema.contentInteractions.worldId, worldId),
        // Members are always actors of this world. Saying so lets Postgres read only its actors,
        // not every actor on the site (ADR 123).
        eq(schema.actors.worldId, worldId),
        inArray(schema.contentInteractions.kind, ["up", "down"]),
        inArray(schema.actors.driver, [...MEMBER_DRIVERS]),
        ne(schema.contentInteractions.actorId, schema.content.authorActorId),
      ),
    )
    .groupBy(schema.content.authorActorId);
  return new Map(rows.map(({ authorId, total }) => [authorId, total]));
}
