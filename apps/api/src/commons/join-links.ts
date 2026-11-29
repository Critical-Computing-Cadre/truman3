import { randomBytes } from "node:crypto";
import { type NewJoinLink, worldState } from "@truman3/core";
import { type Database, schema, type Transaction } from "@truman3/db";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import type { Grant } from "./grant.ts";
import { findMadeWorld, isMade, type MadeWorldRow } from "./worlds.ts";

/** Join links: one address for a group of made worlds, and which world an arrival gets. ADR 110. */

/** Sixteen characters that are safe in an address. */
const newCode = () => randomBytes(12).toString("base64url");

/**
 * Makes a link over some of the grant's worlds, or null if any of them isn't one. A simulated
 * world takes no people (ADR 116), so a link that names one is a problem, said back.
 */
export async function makeJoinLink(db: Database, grant: Grant, asked: NewJoinLink) {
  const simulated: string[] = [];
  for (const worldId of asked.worldIds) {
    const world = await findMadeWorld(db, grant, worldId);
    if (!world) {
      return null;
    }
    if (world.simulated) {
      simulated.push(world.id);
    }
  }
  if (simulated.length > 0) {
    return {
      problem: `A simulated world takes no people, so a join link can't lead to one: ${simulated.join(", ")}.`,
    };
  }
  const [link] = await db
    .insert(schema.joinLinks)
    .values({
      code: newCode(),
      studyId: grant.studyId,
      fill: asked.fill,
      worldIds: asked.worldIds,
      madeByGrantId: grant.id,
    })
    .returning();
  if (!link) {
    throw new Error("The join link wasn't saved.");
  }
  return link;
}

/**
 * The world of a join link that takes the next arrival, or null if none can. Its worlds' rows are
 * locked until the transaction ends, so two people arriving at once can't both take a last place.
 * `balanced` picks the open world with the fewest people, and the earliest made of those.
 * `in-order` picks the first open one in the link's order.
 */
export async function pickWorld(
  tx: Transaction,
  studyId: string,
  code: string,
  now: Date,
): Promise<{ world: MadeWorldRow; armShare: number } | null> {
  const [link] = await tx
    .select()
    .from(schema.joinLinks)
    .where(and(eq(schema.joinLinks.code, code), eq(schema.joinLinks.studyId, studyId)));
  if (!link || link.worldIds.length === 0) {
    return null;
  }
  const rows = await tx
    .select()
    .from(schema.worlds)
    .where(inArray(schema.worlds.id, link.worldIds))
    .orderBy(asc(schema.worlds.id))
    .for("update");
  // Never a simulated world, whatever the link says (ADR 116).
  const worlds = rows.filter(isMade).filter(({ simulated }) => !simulated);
  const counts = await tx
    .select({ worldId: schema.worldMemberships.worldId, total: count() })
    .from(schema.worldMemberships)
    .where(
      and(
        inArray(schema.worldMemberships.worldId, link.worldIds),
        isNull(schema.worldMemberships.leftAt),
      ),
    )
    .groupBy(schema.worldMemberships.worldId);
  const people = new Map(counts.map(({ worldId, total }) => [worldId, total]));
  const peopleIn = (world: MadeWorldRow) => people.get(world.id) ?? 0;

  const open = worlds.filter((world) => worldState(world, peopleIn(world), now) === "open");
  const place = (world: MadeWorldRow) => link.worldIds.indexOf(world.id);
  // Rows come earliest made first, and the sort keeps that order among equals.
  const [world] =
    link.fill === "in-order"
      ? open.sort((a, b) => place(a) - place(b))
      : open.sort((a, b) => peopleIn(a) - peopleIn(b));
  if (!world) {
    return null;
  }
  const sameArm = worlds.filter(({ conditionId }) => conditionId === world.conditionId).length;
  return { world, armShare: sameArm / worlds.length };
}
