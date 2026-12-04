import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "./testing.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  await database.destroy();
});

const STUDY_VERSION = "01a22fbc-8ac2-72c4-843e-bf79a28a709c";
const WORLD = "01a23d91-134d-78f3-8166-02c23e2d0ffc";

/**
 * How Postgres would run a query, with reading a whole table made as costly as it can be. It still
 * reads the whole table when no index fits, so the plan says whether one does, with no rows needed.
 */
async function planOf(query: string): Promise<string> {
  return database.ownerDb.transaction(async (tx) => {
    await tx.execute(sql.raw("set local enable_seqscan = off"));
    const rows = await tx.execute(sql.raw(`explain ${query}`));
    return rows.map((row) => String(row["QUERY PLAN"])).join("\n");
  });
}

// A staging load test found every feed load read all of `content`, every post from every world and
// every study on the site, to find a world's hundred (ADR 123). The cost grew with the whole site.
describe("the content a world sees is found by index, not by reading every row", () => {
  it.each([
    [
      "a feed: the study's scripted content and the world's own",
      `select * from content where (study_version_id = '${STUDY_VERSION}' and world_id is null) or world_id = '${WORLD}'`,
    ],
    [
      "live updates: scripted content that has come due",
      `select id from content where world_id is null and study_version_id = '${STUDY_VERSION}' and offset_ms > 0 and offset_ms <= 60000`,
    ],
    [
      "a story or a post by its address: scripted or the world's own",
      `select * from content where kind = 'story' and study_version_id = '${STUDY_VERSION}' and (world_id is null or world_id = '${WORLD}')`,
    ],
  ])("%s", async (_name, query) => {
    expect(await planOf(query)).not.toContain("Seq Scan on content");
  });
});
