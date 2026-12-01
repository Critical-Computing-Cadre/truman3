import { civicOn, type StudySettings } from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { eq } from "drizzle-orm";

/**
 * The civic door (ADR 122): documents on seats, votes, and motions. The Long Commons sets them up,
 * people choose and raise, and Truman counts and records. It decides nothing: who won, or whether a
 * recall passed, is for the Long Commons.
 */

/** Whether the newest version of a grant's study turns on the civic door, for `about`. */
export async function civicOpenForStudy(db: Database, studyId: string): Promise<boolean> {
  const versions = await db
    .select({ settings: schema.studyVersions.settings, version: schema.studyVersions.version })
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.studyId, studyId));
  const newest = versions.sort((a, b) => b.version - a.version)[0];
  return newest !== undefined && civicOn(newest.settings as StudySettings);
}
