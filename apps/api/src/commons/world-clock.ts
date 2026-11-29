import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The clock of a simulation copy (ADR 116). A simulated world has a time of its own, and the
 * routes participants use ask the API's one clock what time it is (ADR 56). So in a copy that
 * clock answers with the time of the world the request under way is for, and with the real time
 * for everything else. The time travels with the request, including a request a seat's action
 * makes inside the server, so two worlds acted in at the same moment each see their own.
 */
const worldTime = new AsyncLocalStorage<Date>();

/** A clock that gives the time `atWorldTime` set for the request under way, or the real time. */
export const worldClock =
  (real: () => Date): (() => Date) =>
  () =>
    worldTime.getStore() ?? real();

/** Runs something at a simulated world's time. Everything it starts sees that time as the clock. */
export const atWorldTime = <T>(time: Date, run: () => Promise<T>): Promise<T> =>
  worldTime.run(time, run);
