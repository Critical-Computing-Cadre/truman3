import postgres from "postgres";

// Making and dropping a whole database, for the simulation copy (ADR 116). Both connect to the
// database in `url` and act on another one on the same server, by name.

/** A name that's safe to put in quotes in a statement: letters, numbers, and underscores. */
const PLAIN_NAME = /^[a-z][a-z0-9_]*$/;

function plain(name: string) {
  if (!PLAIN_NAME.test(name)) {
    throw new Error(`"${name}" isn't a database name this will make or drop.`);
  }
  return name;
}

/** Makes a database if there isn't one by that name. Returns whether it made it. */
export async function createDatabaseIfMissing(url: string, name: string): Promise<boolean> {
  const admin = postgres(url, { onnotice: () => {}, max: 1 });
  try {
    const found = await admin`select 1 from pg_database where datname = ${plain(name)}`;
    if (found.length > 0) {
      return false;
    }
    await admin.unsafe(`create database "${plain(name)}"`);
    return true;
  } finally {
    await admin.end();
  }
}

/** Drops a database, if it's there. Returns whether there was one. */
export async function dropDatabase(url: string, name: string): Promise<boolean> {
  const admin = postgres(url, { onnotice: () => {}, max: 1 });
  try {
    const found = await admin`select 1 from pg_database where datname = ${plain(name)}`;
    if (found.length === 0) {
      return false;
    }
    await admin.unsafe(`drop database "${plain(name)}"`);
    return true;
  } finally {
    await admin.end();
  }
}
