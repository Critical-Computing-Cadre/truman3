import { z } from "zod";

// What Truman offers something outside it that holds a commons grant: worlds made on request, and
// later seats and a record. These shapes are copied from the Long Commons platform contract, and
// will be checked against that contract's own test suite when it exists. See ADR 110.

/** The version of the contract these shapes follow. */
export const COMMONS_CONTRACT = "0.1";

/** The most named values a world can carry. */
export const MAX_WORLD_VALUES = 20;
const MAX_VALUE_LENGTH = 100;

export const WorldState = z.enum(["planned", "open", "running", "paused", "closed"]);
export type WorldState = z.infer<typeof WorldState>;

const worldValues = z
  .record(z.string().min(1).max(MAX_VALUE_LENGTH), z.string().max(MAX_VALUE_LENGTH))
  .refine((values) => Object.keys(values).length <= MAX_WORLD_VALUES, {
    message: `A world can carry at most ${MAX_WORLD_VALUES} values.`,
  });

const newWorldFields = z.object({
  /** A frozen version of the grant's study, as `slug@version`. */
  studyVersion: z.string().min(1),
  /** One of that version's conditions. Everyone in the world is in it. */
  arm: z.string().min(1),
  /** Named values the study's beats can test. */
  values: worldValues.default({}),
  /** How many people it takes. Seats don't count. */
  size: z.number().int().min(1),
  opensAt: z.iso.datetime(),
  arrivalsCloseAt: z.iso.datetime(),
  closesAt: z.iso.datetime(),
  /** A world on a clock the caller moves. Truman doesn't run these yet. */
  simulated: z.boolean().default(false),
});

export const NewWorld = newWorldFields.refine(
  ({ opensAt, arrivalsCloseAt, closesAt }) =>
    Date.parse(opensAt) <= Date.parse(arrivalsCloseAt) &&
    Date.parse(arrivalsCloseAt) <= Date.parse(closesAt),
  { message: "A world opens, then arrivals close, then it closes, in that order." },
);
export type NewWorld = z.infer<typeof NewWorld>;

export const World = newWorldFields.extend({
  id: z.string(),
  state: WorldState,
  people: z.number().int(),
  seats: z.number().int(),
  /** The platform's present. */
  now: z.iso.datetime(),
});
export type World = z.infer<typeof World>;

export const NewJoinLink = z.object({
  worldIds: z.array(z.string()).min(1),
  /** `balanced` sends each arrival to the open world with the fewest people. */
  fill: z.enum(["balanced", "in-order"]),
});
export type NewJoinLink = z.infer<typeof NewJoinLink>;

export const JoinLink = z.object({ id: z.string(), url: z.string() });
export type JoinLink = z.infer<typeof JoinLink>;

export const About = z.object({
  contract: z.string(),
  platform: z.string(),
  doors: z.object({
    worlds: z.boolean(),
    seats: z.boolean(),
    record: z.boolean(),
    clock: z.boolean(),
    civic: z.boolean(),
    scheduled: z.boolean(),
  }),
});
export type About = z.infer<typeof About>;

export const RefusalCode = z.enum([
  "no-grant",
  "wrong-study",
  "not-found",
  "invalid",
  "world-not-open",
  "world-paused",
  "world-closed",
  "seat-paused",
  "unknown-action",
  "not-simulated",
  "clock-backwards",
  "rule",
]);
export type RefusalCode = z.infer<typeof RefusalCode>;

export const Refusal = z.object({ error: RefusalCode, message: z.string() });
export type Refusal = z.infer<typeof Refusal>;

/**
 * Where a made world is in its life. Closed wins over paused, and paused over the rest. It's open
 * while it can still take people, and running once it's full or arrivals have closed.
 */
export function worldState(
  world: {
    opensAt: Date;
    arrivalsCloseAt: Date;
    closesAt: Date;
    pausedAt: Date | null;
    closedAt: Date | null;
    size: number;
  },
  people: number,
  now: Date,
): WorldState {
  if (world.closedAt || now >= world.closesAt) {
    return "closed";
  }
  if (world.pausedAt) {
    return "paused";
  }
  if (now < world.opensAt) {
    return "planned";
  }
  return people < world.size && now < world.arrivalsCloseAt ? "open" : "running";
}
