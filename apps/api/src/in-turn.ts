/**
 * Runs work one at a time for each key, such as a participant, in the order it's asked for. For work
 * that would wait for a lock in the database: waiting here doesn't hold a connection, which everyone
 * shares. It's for this copy of the API, so the lock is still needed.
 */
export function createTurns() {
  const last = new Map<string, Promise<unknown>>();
  const inTurn = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    // After whatever's before it, whether that worked or not.
    const mine = (last.get(key) ?? Promise.resolve()).then(work, work);
    last.set(key, mine);
    try {
      return await mine;
    } finally {
      if (last.get(key) === mine) {
        last.delete(key);
      }
    }
  };
  return Object.assign(inTurn, { waiting: () => last.size });
}
