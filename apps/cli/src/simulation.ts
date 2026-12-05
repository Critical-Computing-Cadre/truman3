// The simulation copy's own database (ADR 116): a second database on the same server as
// DATABASE_URL, with `_simulation` on its name. It holds only simulated runs, and can be dropped.

const SUFFIX = "_simulation";

/** The name of the database an address is for. */
export function databaseNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
}

/** The copy's database address, from the address of the Truman it's a copy of. */
export function simulationDatabaseUrl(url: string): string {
  const name = databaseNameOf(url);
  if (!name) {
    throw new Error("DATABASE_URL names no database, so there's nothing to name the copy's after.");
  }
  if (name.endsWith(SUFFIX)) {
    throw new Error(
      `DATABASE_URL is already a simulation copy's database (${name}). Point it at your Truman's own.`,
    );
  }
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    throw new Error(
      `DATABASE_URL's database is named "${name}". A simulation copy's database is that name with ${SUFFIX} added, and it's only made for a name of lowercase letters, numbers and underscores.`,
    );
  }
  const copy = new URL(url);
  copy.pathname = `/${name}${SUFFIX}`;
  return copy.toString();
}

/**
 * Whether a database may be dropped by `pnpm simulation drop`: only one named as a copy's is, so
 * a wrong address can never take a Truman's own data.
 */
export function mayDrop(name: string): boolean {
  return /^[a-z][a-z0-9_]*_simulation$/.test(name);
}

/**
 * What to say when the database DATABASE_URL names isn't there. The copy's database is made by
 * connecting to that one, so Postgres refuses with 3D000 before anything is made. Anything else
 * returns undefined, to be thrown as it is.
 */
export function missingDatabaseMessage(error: unknown, base: string): string | undefined {
  if ((error as { code?: string } | null)?.code !== "3D000") {
    return undefined;
  }
  const name = databaseNameOf(base);
  return `The database ${name}, which DATABASE_URL names, doesn't exist yet. The simulation copy's database is made through it. Make it first, with createdb ${name}, then run pnpm simulation again.`;
}
