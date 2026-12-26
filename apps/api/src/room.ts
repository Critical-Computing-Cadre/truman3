/** What someone's told when there isn't any. */
export const BUSY = "The server is busy with other uploads. Please try again in a minute.";
/** The same for a program: when to send it again, in seconds. */
export const TRY_LATER = { "retry-after": "30" };

/**
 * Room in the server's memory for what it has to hold whole, such as a photo or a zip while it's
 * checked (ADR 136). Each thing takes its size before it's read and gives it back when it's done
 * with. When there's no room, or one person has had their share, it isn't read at all.
 *
 * It's this copy of the API's own memory, so it's counted here and not in the database.
 */
export function createRoom({ total, each }: { total: number; each: number }) {
  let held = 0;
  const heldBy = new Map<string, number>();
  return {
    /** Takes this much for someone. Call what it returns to give it back. Null if there's no room. */
    take(who: string, bytes: number): (() => void) | null {
      const theirs = heldBy.get(who) ?? 0;
      if (held + bytes > total || theirs + bytes > each) {
        return null;
      }
      held += bytes;
      heldBy.set(who, theirs + bytes);
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        held -= bytes;
        const left = (heldBy.get(who) ?? 0) - bytes;
        if (left > 0) {
          heldBy.set(who, left);
        } else {
          heldBy.delete(who);
        }
      };
    },
    held: () => held,
  };
}

export type Room = ReturnType<typeof createRoom>;
