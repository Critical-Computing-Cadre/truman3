import { spawn } from "node:child_process";
import path from "node:path";
import {
  applyAppRole,
  createDatabaseIfMissing,
  createDb,
  dropDatabase,
  runMigrations,
} from "@truman3/db";
import {
  databaseNameOf,
  mayDrop,
  missingDatabaseMessage,
  simulationDatabaseUrl,
} from "./simulation.ts";

const USAGE = `Usage:
  pnpm simulation        starts a simulation copy of Truman: its own database, and the API on
                         SIMULATION_PORT (3200 unless set). For simulated worlds, each on a clock
                         its caller moves, with models playing the participants. ADR 116.
  pnpm simulation url    prints the copy's DATABASE_URL, for pnpm admin and pnpm study
  pnpm simulation drop   deletes the copy's database`;

const [command, ...rest] = process.argv.slice(2);
const base = process.env.DATABASE_URL;
if (!base) {
  throw new Error("DATABASE_URL isn't set. Copy .env.example to .env.");
}
if (rest.length > 0 || (command && !["url", "drop"].includes(command))) {
  console.error(USAGE);
  process.exit(1);
}
const url = simulationDatabaseUrl(base);
const name = databaseNameOf(url);

if (command === "url") {
  console.log(url);
} else if (command === "drop") {
  if (!mayDrop(name)) {
    throw new Error(`"${name}" isn't a simulation copy's database, so it's left alone.`);
  }
  try {
    console.log(
      (await dropDatabase(base, name))
        ? `Deleted the database ${name}.`
        : `There's no database ${name}.`,
    );
  } catch (error) {
    // Postgres won't drop a database something is connected to.
    if ((error as { code?: string }).code !== "55006") {
      throw error;
    }
    console.error(
      `The database ${name} is in use. Stop the simulation copy, and anything else connected to it, then try again.`,
    );
    process.exit(1);
  }
} else {
  if (process.env.HOSTED === "true") {
    throw new Error(
      "HOSTED is on. A simulation copy is never a hosted Truman. Take HOSTED out of the environment.",
    );
  }
  try {
    if (await createDatabaseIfMissing(base, name)) {
      console.log(`Made the database ${name}.`);
    }
  } catch (error) {
    const message = missingDatabaseMessage(error, base);
    if (!message) {
      throw error;
    }
    console.error(message);
    process.exit(1);
  }
  const database = createDb(url);
  await runMigrations(database.db);
  await applyAppRole(database.db, { password: process.env.DATABASE_APP_PASSWORD });
  await database.close();

  const port = process.env.SIMULATION_PORT ?? "3200";
  console.log(
    [
      "",
      `Starting a simulation copy on http://localhost:${port}, with the database ${name}.`,
      "It's for simulated worlds only. Don't send participants to it.",
      "To set it up, run pnpm admin and pnpm study with DATABASE_URL set to what `pnpm simulation url` prints.",
      "",
    ].join("\n"),
  );
  const server = spawn(process.execPath, ["src/server.ts"], {
    cwd: path.resolve(import.meta.dirname, "../../api"),
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url, PORT: port, SIMULATION: "true", HOSTED: "false" },
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => server.kill(signal));
  }
  server.on("exit", (code) => process.exit(code ?? 0));
}
