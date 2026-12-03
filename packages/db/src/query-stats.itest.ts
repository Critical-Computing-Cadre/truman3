import { readFileSync } from "node:fs";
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

  it("is skipped, not failed, where the owner may not create it", async () => {
    // Plain Postgres lets only a superuser create it. RDS lets its owner, but a lab hosting Truman
    // on its own Postgres may have an owner who isn't one, and its updates have to still run.
    const migration = readFileSync(
      new URL("../migrations/0093_query_stats.sql", import.meta.url),
      "utf8",
    );
    const role = `not_super_${Date.now()}`;
    await database.ownerDb.execute(sql.raw(`create role ${role} nosuperuser`));
    try {
      await database.ownerDb.transaction(async (tx) => {
        await tx.execute(sql.raw("drop extension pg_stat_statements"));
        await tx.execute(sql.raw(`set local role ${role}`));
        await tx.execute(sql.raw(migration));
        await tx.execute(sql.raw("reset role"));
        const rows = await tx.execute(
          sql`select extname from pg_extension where extname = 'pg_stat_statements'`,
        );
        expect(rows).toHaveLength(0);
        tx.rollback();
      });
    } catch (error) {
      if (!(error instanceof Error && error.message.includes("Rollback"))) throw error;
    } finally {
      await database.ownerDb.execute(sql.raw(`drop role ${role}`));
    }
  });
});
