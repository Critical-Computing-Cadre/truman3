import { z } from "zod";

// What Truman offers something outside it that holds a commons grant: worlds made on request, and
// later seats and a record. These shapes are copied from the Long Commons platform contract, and
// will be checked against that contract's own test suite when it exists. See ADR 110.

/**
 * The version of the contract these shapes follow. 0.3 added the civic door (a document on a
 * seat, votes, and motions), which Truman doesn't have: `about` says so, and nothing else in 0.3
 * changes what a platform without it does.
 */
export const COMMONS_CONTRACT = "0.4";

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

/**
 * The twelve kinds of thing a member can do, the same on any platform, so a measure such as
 * participation means the same on a forum and in a chat. A platform keeps its own action names
 * beside the class.
 */
export const CommonClass = z.enum([
  "write",
  "reply",
  "react",
  "report",
  "vote",
  "message",
  "look",
  "answer",
  "join",
  "leave",
  "withdraw",
  "moderate",
]);
export type CommonClass = z.infer<typeof CommonClass>;

/** Who did something: a person, the platform's own cast, a seat of either kind, or the platform. */
export const ActorKind = z.enum(["participant", "cast", "resident", "stand-in", "platform"]);
export type ActorKind = z.infer<typeof ActorKind>;

/** A resident joins from outside as a member. A stand-in plays a participant in a simulated world. */
export const SeatKind = z.enum(["resident", "stand-in"]);
export type SeatKind = z.infer<typeof SeatKind>;

const newSeatFields = z.object({
  username: z.string().min(1).max(40),
  profile: z.record(z.string(), z.unknown()).default({}),
  kind: SeatKind,
  /** Another member of the world this seat acts for, by pseudonym. */
  owner: z.string().optional(),
});
export const NewSeat = newSeatFields;
export type NewSeat = z.infer<typeof NewSeat>;

/** Who something is for, by pseudonym. Nobody else sees it, votes in it, or raises it. */
const only = z.array(z.string()).min(1).optional();

/** A document on a seat, such as a resident's mandate, shown on its profile (ADR 122). */
export const SeatDocument = z.object({
  title: z.string().min(1).max(200),
  text: z.string().max(20000),
  only,
});
export type SeatDocument = z.infer<typeof SeatDocument>;

export const Seat = newSeatFields.extend({
  id: z.string(),
  worldId: z.string(),
  pseudonym: z.string(),
  paused: z.boolean(),
  document: SeatDocument.optional(),
});
export type Seat = z.infer<typeof Seat>;

export const CatalogAction = z.object({
  name: z.string(),
  kind: z.enum(["act", "look"]),
  class: CommonClass,
  description: z.string(),
  /** A JSON Schema for the action's input. */
  input: z.record(z.string(), z.unknown()),
});
export type CatalogAction = z.infer<typeof CatalogAction>;

export const ActRequest = z.object({
  action: z.string(),
  input: z.record(z.string(), z.unknown()),
  /** The caller's own ID for this action. Sent again, the action isn't done again. */
  clientId: z.string().min(8).max(200),
});
export type ActRequest = z.infer<typeof ActRequest>;

export const ActResult = z.object({ eventId: z.string(), result: z.unknown() });
export type ActResult = z.infer<typeof ActResult>;

export const LookRequest = z.object({
  action: z.string(),
  input: z.record(z.string(), z.unknown()),
});
export type LookRequest = z.infer<typeof LookRequest>;

export const LookResult = z.object({ result: z.unknown() });
export type LookResult = z.infer<typeof LookResult>;

/** Something written under a seat's name at a set time, by the platform, as the study's own act. */
export const Placed = z.object({
  /** The caller's own id for it. The same one sent twice is placed once. */
  id: z.string().min(1).max(100),
  /** By the world's clock. */
  at: z.iso.datetime(),
  text: z.string().min(1).max(5000),
});
export type Placed = z.infer<typeof Placed>;

/** Items of the study's own script to run in a world, each at a set time. */
export const Scheduled = z.object({
  /** At most a thousand in one call, far more than a study's schedule for one world. */
  items: z.array(z.object({ id: z.string().min(1).max(100), at: z.iso.datetime() })).max(1000),
});
export type Scheduled = z.infer<typeof Scheduled>;

/** A vote the Long Commons opens in a world, for its people to choose in (ADR 122). */
export const NewVote = z.object({
  title: z.string().min(1).max(200),
  /** Who it's about, by pseudonym. */
  about: z.string().optional(),
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1),
        choices: z.array(z.object({ id: z.string().min(1), text: z.string().min(1) })).min(2),
      }),
    )
    .min(1),
  only,
  /** How many voters it takes, for the page to say. Truman decides nothing from it. */
  needed: z.int().min(1).optional(),
  closesAt: z.iso.datetime({ offset: true }),
});
export type NewVote = z.infer<typeof NewVote>;

export const Vote = z.strictObject({
  ...NewVote.shape,
  id: z.string(),
  worldId: z.string(),
  state: z.enum(["open", "closed"]),
  /** How many members have chosen in at least one item. */
  voters: z.int().min(0),
  /** For each item, how many chose each choice, by each member's latest choice. */
  counts: z.record(z.string(), z.record(z.string(), z.int().min(0))),
});
export type Vote = z.infer<typeof Vote>;

/** Something members may raise, such as a recall. Raising one is an event and nothing more. */
export const Motion = z.object({
  id: z.string().min(1),
  title: z.string().min(1).max(200),
  /** Who it's about, by pseudonym. On that member's profile, as a button. */
  about: z.string().optional(),
  only,
});
export type Motion = z.infer<typeof Motion>;

export const Motions = z.object({ motions: z.array(Motion) });
export type Motions = z.infer<typeof Motions>;

export const RecordEvent = z.object({
  id: z.string(),
  /** Pass the last one back as `after` to read on from there. */
  cursor: z.string(),
  worldId: z.string(),
  at: z.iso.datetime(),
  actor: z.object({ pseudonym: z.string(), kind: ActorKind }),
  /** The platform's own name for what happened. */
  action: z.string(),
  class: CommonClass,
  target: z.object({ type: z.string(), id: z.string() }).optional(),
  /** For a reply: what it replies to. */
  inReplyTo: z.object({ type: z.string(), id: z.string() }).optional(),
  /** Set on a placed or scheduled item the measures watch: the id it was given (ADR 120). */
  watched: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
  /** What it made has since been withdrawn or removed, so its words aren't here. */
  wiped: z.boolean(),
});
export type RecordEvent = z.infer<typeof RecordEvent>;

export const RecordPage = z.object({ events: z.array(RecordEvent), next: z.string().nullable() });
export type RecordPage = z.infer<typeof RecordPage>;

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
  /** Asked too often. Nothing was done, and the same call can be made again later. */
  "too-many-calls",
  /** The vote has closed. */
  "vote-closed",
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
