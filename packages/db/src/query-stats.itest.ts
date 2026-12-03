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

describe("Postgres's record of each query's time (pg_stat_statements)", () => {
  it("is installed, so a load test can see which queries use the database's CPU", async () => {
    const rows = await database.db.execute(
      sql`select extname from pg_extension where extname = 'pg_stat_statements'`,
    );
    expect(rows).toHaveLength(1);
  });
});
