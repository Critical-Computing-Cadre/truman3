import type { Attachment, Flair, Poll, Stream } from "@truman3/core";
import { type SQL, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`uuidv7()`);

const time = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

const inList = (column: AnyPgColumn, values: readonly string[]): SQL =>
  sql`${column} in (${sql.raw(values.map((value) => `'${value}'`).join(", "))})`;

/**
 * Each time a lab's own key was used by someone other than this server, or changed (ADR 83). AWS
 * reports them, and the lab is told. Kept after the team's other data would be, as a record.
 */
export const keyEvents = pgTable(
  "key_events",
  {
    id: id(),
    teamId: uuid("team_id")
      .notNull()
      .references((): AnyPgColumn => teams.id),
    /** AWS's own ID for the event, so one reported twice is recorded once. */
    eventId: text("event_id").notNull().unique(),
    /** `used`: something was read with the key. `changed`: the key or who may use it was changed. */
    kind: text().notNull(),
    /** What AWS calls it, such as Decrypt or PutKeyPolicy. */
    action: text().notNull(),
    /** Who did it, as AWS names them. */
    by: text().notNull(),
    at: time("at").notNull(),
    /** When the lab's owners were emailed about it. Empty if it was covered by an earlier email. */
    notifiedAt: time("notified_at"),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    check("key_events_kind", inList(table.kind, ["used", "changed"])),
    index("key_events_team").on(table.teamId, table.at),
  ],
);

/** A research team. One lab for now, and a hosted version could hold many (see ADR 11). */
export const teams = pgTable(
  "teams",
  {
    id: id(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    createdAt: time("created_at").notNull().defaultNow(),
    /**
     * On a hosted Truman, a lab that applies waits for an operator to approve it, and can be
     * suspended. A team made on the server is approved from the start. ADR 70.
     */
    status: text().notNull().default("approved"),
    /** What a lab said when it applied: its institution and what it wants Truman for. */
    application: jsonb(),
    /** The most this team may use. Unset means no limit. See TeamLimits in packages/core. */
    limits: jsonb().notNull().default({}),
    /** When an operator last approved or suspended it, and who. */
    decidedAt: time("decided_at"),
    decidedBy: text("decided_by"),
    /**
     * The lab's own Claude key, encrypted with TRUMAN_SECRET_KEY like Prolific tokens. Its model
     * use is then paid by the lab. ADR 71.
     */
    anthropicKeyEncrypted: text("anthropic_key_encrypted"),
    /** The key's last few characters, so the lab can tell which key it is. */
    anthropicKeyHint: text("anthropic_key_hint"),
    /**
     * The lab's own key in the key service, made when it first opens a study to participants, and
     * the data key it wraps. What ties its data to real people is stored under them. ADR 82.
     */
    keyId: text("key_id"),
    dataKeyWrapped: text("data_key_wrapped"),
  },
  (table) => [check("teams_status", inList(table.status, ["pending", "approved", "suspended"]))],
);

export const researchers = pgTable("researchers", {
  id: id(),
  /** Stored in lowercase. */
  email: text().notNull().unique(),
  name: text().notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: time("created_at").notNull().defaultNow(),
  /**
   * Runs a hosted Truman: approves labs and sets their limits, on a page that shows counts, never
   * participants' data. Set on the server with `pnpm admin operator`. ADR 70.
   */
  operator: boolean().notNull().default(false),
});

export const teamMemberships = pgTable(
  "team_memberships",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id),
    researcherId: uuid("researcher_id")
      .notNull()
      .references(() => researchers.id),
    role: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.researcherId] }),
    check("team_memberships_role", inList(table.role, ["owner", "editor", "viewer"])),
  ],
);

/** Researchers' signed-in sessions, kept apart from participants'. Only a hash is stored. */
export const researcherSessions = pgTable(
  "researcher_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    researcherId: uuid("researcher_id")
      .notNull()
      .references(() => researchers.id, { onDelete: "cascade" }),
    createdAt: time("created_at").notNull().defaultNow(),
    expiresAt: time("expires_at").notNull(),
  },
  (table) => [index("researcher_sessions_researcher").on(table.researcherId)],
);

/**
 * A researcher's personal access tokens, for agents working through the API on their behalf, such
 * as the MCP server. Only a hash is stored, and each can be revoked. See ADR 64.
 */
export const researcherTokens = pgTable(
  "researcher_tokens",
  {
    id: id(),
    researcherId: uuid("researcher_id")
      .notNull()
      .references(() => researchers.id, { onDelete: "cascade" }),
    /** What the researcher called it, like "Claude Code on my laptop". */
    name: text().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: time("created_at").notNull().defaultNow(),
    expiresAt: time("expires_at").notNull(),
    lastUsedAt: time("last_used_at"),
    revokedAt: time("revoked_at"),
  },
  (table) => [index("researcher_tokens_researcher").on(table.researcherId)],
);

export const studies = pgTable("studies", {
  id: id(),
  /** Empty only for studies imported before any team exists. */
  teamId: uuid("team_id").references(() => teams.id),
  slug: text().notNull().unique(),
  /** The version new participants get. Empty means it isn't open to new participants. */
  liveVersionId: uuid("live_version_id").references((): AnyPgColumn => studyVersions.id),
  /**
   * Christof's kill switches: stops live writing for the whole study, or for these people in the
   * cast, by username, at once. Beats still happen, with their fallback lines. See ADR 52.
   */
  livePaused: boolean("live_paused").notNull().default(false),
  pausedActors: text("paused_actors").array().notNull().default(sql`'{}'`),
  /** Whether launching a version whose scenario tests haven't passed shows a warning. ADR 57. */
  warnUntested: boolean("warn_untested").notNull().default(true),
  /** When it was archived: hidden from the Studies page until it's restored. ADR 58. */
  archivedAt: time("archived_at"),
  createdAt: time("created_at").notNull().defaultNow(),
  /**
   * The domain its participants use, such as eatsnap.love, so the address doesn't say "research".
   * One of the server's PARTICIPANT_DOMAINS. Empty means PARTICIPANT_APP_URL. ADR 74.
   */
  participantDomain: text("participant_domain"),
});

/**
 * A credential for one study that lets something outside Truman make worlds for it, and later put
 * accounts in them. It reaches participants, so it's separate from researchers' tokens, which
 * can't (ADR 64). Only its hash is kept. See ADR 110.
 */
export const commonsGrants = pgTable(
  "commons_grants",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id, { onDelete: "cascade" }),
    /** What the researcher called it. */
    name: text().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: uuid("created_by").references(() => researchers.id, { onDelete: "set null" }),
    createdAt: time("created_at").notNull().defaultNow(),
    /** Empty means it lasts until it's revoked. */
    expiresAt: time("expires_at"),
    lastUsedAt: time("last_used_at"),
    revokedAt: time("revoked_at"),
  },
  (table) => [index("commons_grants_study").on(table.studyId)],
);

export const studyVersions = pgTable(
  "study_versions",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    version: integer().notNull(),
    /** The study's resolved settings, frozen. Includes the values of anything that was defaulted. */
    settings: jsonb().notNull(),
    /** Page text, keyed by the name the flow uses. */
    pages: jsonb().notNull().default({}),
    /**
     * The sample items on its preview pages, as the study definition has them (`previewItems`),
     * with each picture as its stored key. A study's own items, and the defaults saving a version
     * copied in for a page that had none.
     */
    previewItems: jsonb("preview_items").notNull().default([]),
    /** Identifies this exact content, so importing it twice doesn't create a new version. */
    contentHash: text("content_hash").notNull(),
    /** Seeds everything random about the version, like like counts and assignment blocks. */
    seed: bigint({ mode: "number" }).notNull(),
    frozenAt: time("frozen_at"),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [unique().on(table.studyId, table.version)],
);

export const conditions = pgTable(
  "conditions",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    key: text().notNull(),
    factors: jsonb().notNull().default({}),
    weight: integer().notNull().default(1),
  },
  (table) => [
    unique().on(table.studyVersionId, table.key),
    unique().on(table.id, table.studyVersionId),
    check("conditions_weight_nonnegative", sql`${table.weight} >= 0`),
  ],
);

export const worlds = pgTable(
  "worlds",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    mode: text().notNull().default("solo"),
    seed: bigint({ mode: "number" }).notNull(),
    /**
     * When its study time starts. A shared world waiting for people has this in the future, at the
     * latest it may start, and it's moved to when it fills, if that's sooner. See ADR 67.
     */
    startedAt: time("started_at").notNull().defaultNow(),
    /** A shared world's condition, which everyone who joins it is in. */
    conditionId: uuid("condition_id"),
    closedAt: time("closed_at"),
    // The rest are only set on a world made on request through a commons grant (ADR 110).
    /** How many people it takes. Seats don't count. */
    size: integer(),
    /** When it opens, which is also when its study time starts. */
    opensAt: time("opens_at"),
    /** After this, nobody new arrives. */
    arrivalsCloseAt: time("arrivals_close_at"),
    closesAt: time("closes_at"),
    /** Set while nobody in it can act. Its time keeps running. */
    pausedAt: time("paused_at"),
    /** Named values the study's beats can test, beside its condition. */
    values: jsonb().$type<Record<string, string>>().notNull().default({}),
    /** What members may raise, such as a recall, as the Long Commons last set it (ADR 122). */
    motions: jsonb().$type<{ id: string; title: string; about?: string; only?: string[] }[]>(),
    madeByGrantId: uuid("made_by_grant_id").references(() => commonsGrants.id, {
      onDelete: "set null",
    }),
    /**
     * A world whose members are all played from outside, on a clock its caller moves. Only a
     * simulation copy makes one, and no person is ever in it. See ADR 116.
     */
    simulated: boolean().notNull().default(false),
    /** A simulated world's present. It only goes forward, when its caller moves it. */
    clockAt: time("clock_at"),
  },
  (table) => [
    check("worlds_mode", inList(table.mode, ["solo", "shared"])),
    check("worlds_clock", sql`${table.simulated} = (${table.clockAt} is not null)`),
  ],
);

/**
 * A group of made worlds that one address fills. Someone arriving through it gets a place in one
 * that's open. See ADR 110.
 */
export const joinLinks = pgTable(
  "join_links",
  {
    id: id(),
    /** What the address carries. */
    code: text().notNull().unique(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id, { onDelete: "cascade" }),
    fill: text().notNull(),
    /** In the order given, which `in-order` fills them in. */
    worldIds: uuid("world_ids").array().notNull(),
    madeByGrantId: uuid("made_by_grant_id").references(() => commonsGrants.id, {
      onDelete: "set null",
    }),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [check("join_links_fill", inList(table.fill, ["balanced", "in-order"]))],
);

export const participants = pgTable(
  "participants",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    /**
     * The recruitment ID, such as a Prolific ID. Exports use `id` instead. Where the lab has its own
     * key (ADR 82), this holds a stand-in that only that key can make, and the ID itself is in
     * `externalIdSealed`.
     */
    externalId: text("external_id").notNull(),
    externalIdSealed: text("external_id_sealed"),
    source: text().notNull(),
    status: text().notNull().default("active"),
    /** Which step of the study's flow they're on, counting from 0. */
    flowPosition: integer("flow_position").notNull().default(0),
    /** A researcher trying a study. Kept out of exports and counts. */
    isPilot: boolean("is_pilot").notNull().default(false),
    /**
     * A simulated participant kept as synthetic data. Always a test participant too, so it's out of
     * real exports and counts. It downloads only as synthetic data. See ADR 60.
     */
    synthetic: boolean().notNull().default(false),
    enrolledAt: time("enrolled_at").notNull().defaultNow(),
  },
  (table) => [
    unique().on(table.studyId, table.externalId),
    check("participants_status", inList(table.status, ["active", "completed", "withdrawn"])),
    check("participants_synthetic_is_pilot", sql`not ${table.synthetic} or ${table.isPilot}`),
  ],
);

/** A community posts can belong to. These are part of a version, so they freeze with it. */
export const spaces = pgTable(
  "spaces",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    key: text().notNull(),
    name: text().notNull(),
    description: text(),
    rules: text(),
    picture: text(),
    /** A wide image across the top of its page. */
    banner: text(),
    /** Its color, as #rrggbb. */
    accent: text(),
    startsJoined: boolean("starts_joined").notNull().default(true),
    /** How many members it says it has, before this participant. Null shows no number. */
    baseMembers: integer("base_members"),
    /** What posts in it can be labeled with. */
    postFlair: jsonb("post_flair").$type<Flair[]>().notNull().default([]),
    /** What people in it can show beside their name. */
    userFlair: jsonb("user_flair").$type<Flair[]>().notNull().default([]),
    /** Whether a post a participant writes here has to have flair. */
    requirePostFlair: boolean("require_post_flair").notNull().default(false),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
    position: integer().notNull().default(0),
  },
  (table) => [uniqueIndex("spaces_version_key").on(table.studyVersionId, table.key)],
);

/**
 * Who has joined or left a space. There's only a row once someone has done either, and until then
 * the space's starts_joined decides. Every change is also an event.
 */
export const spaceMemberships = pgTable(
  "space_memberships",
  {
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    spaceId: uuid("space_id")
      .notNull()
      .references(() => spaces.id),
    joined: boolean().notNull(),
    /** The flair this person chose to show here. */
    flair: text(),
  },
  (table) => [primaryKey({ columns: [table.worldId, table.actorId, table.spaceId] })],
);

/** Everyone who appears in a feed. The cast belongs to a version; participants to a world. */
export const actors = pgTable(
  "actors",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    worldId: uuid("world_id").references(() => worlds.id),
    participantId: uuid("participant_id").references(() => participants.id),
    username: text().notNull(),
    profile: jsonb().notNull().default({}),
    driver: text().notNull(),
    driverConfig: jsonb("driver_config").notNull().default({}),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [
    uniqueIndex("actors_cast_username")
      .on(table.studyVersionId, table.username)
      .where(sql`${table.worldId} is null`),
    uniqueIndex("actors_world_username")
      .on(table.worldId, table.username)
      .where(sql`${table.worldId} is not null`),
    // "withdrawn" is a participant who left a shared world: their actor stays, wiped, since others'
    // records point at it, but they don't (ADR 67).
    // "outside" is a seat: an account something outside Truman acts as (ADR 111).
    check(
      "actors_driver",
      inList(table.driver, ["scripted", "llm", "human", "withdrawn", "outside"]),
    ),
    check(
      "actors_human_is_participant",
      sql`(${table.driver} = 'human') = (${table.participantId} is not null)`,
    ),
    check(
      "actors_participant_has_world",
      sql`${table.participantId} is null or ${table.worldId} is not null`,
    ),
  ],
);

/**
 * A member account in one made world that something outside Truman acts as, through a commons
 * grant. Its actor has the driver "outside". It's never a participant. See ADR 111.
 */
export const seats = pgTable(
  "seats",
  {
    id: id(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .unique()
      .references(() => actors.id, { onDelete: "cascade" }),
    /** A resident joins as a member. A stand-in plays a participant, in a simulated world. */
    kind: text().notNull(),
    /** Another member of the world this seat acts for. */
    ownerActorId: uuid("owner_actor_id").references(() => actors.id, { onDelete: "set null" }),
    /** Set while it can't act. */
    pausedAt: time("paused_at"),
    /** Set once it's removed for good. Its actor and what it wrote stay. */
    removedAt: time("removed_at"),
    /** A document on it, such as its mandate, shown on its profile (ADR 122). */
    document: jsonb().$type<{ title: string; text: string; only?: string[] }>(),
    madeByGrantId: uuid("made_by_grant_id").references(() => commonsGrants.id, {
      onDelete: "set null",
    }),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("seats_world").on(table.worldId),
    check("seats_kind", inList(table.kind, ["resident", "stand-in"])),
  ],
);

/**
 * A participant's visits: stretches of use with no gap longer than the study allows (30 minutes
 * unless it says otherwise). A live stream site decides what's on by visit (ADR 112). A row is
 * made the first time something asks, and its last-seen time moves while they keep coming back.
 */
export const visits = pgTable(
  "visits",
  {
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    /** From 1. */
    number: integer().notNull(),
    startedAt: time("started_at").notNull(),
    lastSeenAt: time("last_seen_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.worldId, table.actorId, table.number] })],
);

/**
 * A spell of being on a stream (ADR 112): from when someone opened a live channel to when their
 * page last said it was still there. The page says so every few seconds, so this is right to
 * within a few seconds even if a phone kills the tab. A gap starts a new spell.
 */
export const streamSpells = pgTable(
  "stream_spells",
  {
    id: id(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    /** The stream: a post with a video. */
    contentId: uuid("content_id")
      .notNull()
      .references(() => content.id),
    /** Which of their visits it was on. */
    visit: integer().notNull(),
    joinedAt: time("joined_at").notNull(),
    /** How far into the stream it was when they joined, in seconds. */
    joinedSecondsIn: integer("joined_seconds_in").notNull(),
    lastSeenAt: time("last_seen_at").notNull(),
    lastSecondsIn: integer("last_seconds_in").notNull(),
  },
  (table) => [index("stream_spells_actor").on(table.worldId, table.actorId, table.lastSeenAt)],
);

export const worldMemberships = pgTable(
  "world_memberships",
  {
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    joinedAt: time("joined_at").notNull().defaultNow(),
    notificationsViewedAt: time("notifications_viewed_at"),
    leftAt: time("left_at"),
  },
  (table) => [primaryKey({ columns: [table.worldId, table.participantId] })],
);

/**
 * Every image a participant uploaded, with what a scan said about it (ADR 79). It goes when its
 * participant or its world does, so a withdrawal needs nothing more.
 */
export const uploads = pgTable(
  "uploads",
  {
    id: id(),
    /** Where it's stored: uploads/<world>/<participant>/<name>. */
    key: text().notNull().unique(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    bytes: integer().notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    /** What the scan said. `unscanned` is also what a server that doesn't scan records. */
    scan: text().notNull().default("unscanned"),
    /** What it was flagged for, or why it couldn't be scanned. */
    labels: jsonb().$type<string[]>().notNull().default([]),
    /** Kept from everyone else in a shared world until a researcher decides. */
    held: boolean().notNull().default(false),
    /** Whether a researcher should look at it: flagged, or held without being scanned. */
    needsReview: boolean("needs_review").notNull().default(false),
    decision: text(),
    decidedBy: text("decided_by"),
    decidedAt: time("decided_at"),
  },
  (table) => [
    check("uploads_scan", inList(table.scan, ["clear", "flagged", "unscanned"])),
    check(
      "uploads_decision",
      sql`${table.decision} is null or ${inList(table.decision, ["released", "removed"])}`,
    ),
    index("uploads_world").on(table.worldId),
    index("uploads_participant").on(table.participantId),
  ],
);

/** Append-only. Every (re-)randomization, with what's needed to analyze it. */
export const assignments = pgTable(
  "assignments",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id),
    studyVersionId: uuid("study_version_id").notNull(),
    conditionId: uuid("condition_id").notNull(),
    /** Empty for the first assignment. Used for re-randomization in adaptive designs. */
    decisionPoint: text("decision_point"),
    method: text().notNull(),
    probability: numeric({ mode: "number" }).notNull(),
    /** Method-specific details, such as the block and position for blocked assignment. */
    details: jsonb().notNull().default({}),
    assignedAt: time("assigned_at").notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.conditionId, table.studyVersionId],
      foreignColumns: [conditions.id, conditions.studyVersionId],
    }),
    check("assignments_probability", sql`${table.probability} > 0 and ${table.probability} <= 1`),
  ],
);

/** Where each version is in its assignment sequence. Survives withdrawals, unlike a count. */
export const assignmentCounters = pgTable("assignment_counters", {
  studyVersionId: uuid("study_version_id")
    .primaryKey()
    .references(() => studyVersions.id),
  nextPosition: integer("next_position").notNull().default(0),
});

/**
 * Posts and comments. Scripted content has an `offset_ms` from the start of a world. Content
 * created in a world, such as a participant's comment, has a `world_id` and a `visible_at`.
 */
export const content = pgTable(
  "content",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    worldId: uuid("world_id").references(() => worlds.id),
    parentId: uuid("parent_id").references((): AnyPgColumn => content.id),
    /** The one space a post belongs to. Comments go where their post goes. */
    spaceId: uuid("space_id").references(() => spaces.id),
    authorActorId: uuid("author_actor_id")
      .notNull()
      .references(() => actors.id),
    kind: text().notNull(),
    /** A post's title, on a platform with titles. */
    title: text(),
    body: text().notNull().default(""),
    /** Where a post links to. The server never fetches it. */
    linkUrl: text("link_url"),
    /** The lists a study keeps this post on top of. */
    pinnedOn: text("pinned_on").array().notNull().default(sql`'{}'`),
    /** Whether a study has stopped comments on this post. */
    locked: boolean().notNull().default(false),
    /** Why it's covered until someone clicks it. */
    tags: text().array().notNull().default(sql`'{}'`),
    /** A post's poll, with the counts it starts from. */
    poll: jsonb().$type<Poll>(),
    /** A post's label, from its space's list. */
    flair: text(),
    /** The post this was crossposted from. */
    crosspostOf: uuid("crosspost_of").references((): AnyPgColumn => content.id),
    /** The post this passes along, which can be another repost. */
    repostOf: uuid("repost_of").references((): AnyPgColumn => content.id),
    /**
     * For something the measures watch, placed under a seat's name or from the study's watched.csv:
     * the id it was given (ADR 120). Nothing on a participant's page shows this.
     */
    watched: text(),
    /** The post this quotes. */
    quoteOf: uuid("quote_of").references((): AnyPgColumn => content.id),
    /** How long a story lasts. Null is a day. */
    lastsMs: bigint("lasts_ms", { mode: "number" }),
    /** Someone in the cast who liked it, for "Liked by ... and others." */
    likedByActorId: uuid("liked_by_actor_id").references(() => actors.id),
    /** Where it says it was. */
    place: text(),
    /** People in the cast tagged in it. Each is checked against the cast when a study is saved. */
    taggedActorIds: uuid("tagged_actor_ids").array().notNull().default(sql`'{}'`),
    /** Whether a study tagged whoever is taking part. Each participant gets a notification. */
    tagsParticipant: boolean("tags_participant").notNull().default(false),
    /** For a story, the highlight on its poster's profile that keeps it. */
    highlight: text(),
    /** For a message, who it's to. Messages are only ever between the participant and the cast. */
    recipientActorId: uuid("recipient_actor_id").references(() => actors.id),
    /** For a story, whether it's only for its poster's close friends. */
    closeFriends: boolean("close_friends").notNull().default(false),
    /** Marks it as an ad, with this label. */
    adLabel: text("ad_label"),
    /** For an ad, the text its "Why am I seeing this ad?" sheet shows, in place of the ad-why page. */
    adWhy: text("ad_why"),
    /** Whether this video always or never has a pre-roll ad, whatever the study says (ADR 97). */
    preroll: text().$type<"always" | "never">(),
    /** Makes a post a stream on a live stream site: its visit, where it starts, its viewers (ADR 112). */
    stream: jsonb().$type<Stream>(),
    baseViews: integer("base_views").notNull().default(0),
    baseReposts: integer("base_reposts").notNull().default(0),
    baseQuotes: integer("base_quotes").notNull().default(0),
    /** Its files, in order. Each has a type and a stored key or hosted URL. */
    attachments: jsonb().$type<Attachment[]>().notNull().default([]),
    offsetMs: bigint("offset_ms", { mode: "number" }),
    /**
     * For a scripted line in a stream's chat that a moderator removes on a timer (ADR 114): how
     * far into the stream that is.
     */
    removedOffsetMs: bigint("removed_offset_ms", { mode: "number" }),
    visibleAt: time("visible_at"),
    /** Its order in the study definition, for the scripted ranker. */
    position: integer(),
    baseLikes: integer("base_likes").notNull().default(0),
    baseUps: integer("base_ups").notNull().default(0),
    baseDowns: integer("base_downs").notNull().default(0),
    /** Where it came from: a file, a researcher, a pack, or a model. See packages/drafts. */
    provenance: jsonb().notNull().default({}),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
    /** The ID this had in the study definition, such as a row in posts.csv. */
    sourceRef: text("source_ref"),
    /** For a message to the participant, when it was sent to their phone, in the app. */
    pushedAt: time("pushed_at"),
    /**
     * In a shared world, when its author withdrew. What they wrote is wiped, and left out of feeds,
     * but the row stays, since others' records point at it. See ADR 67.
     */
    withdrawnAt: time("withdrawn_at"),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("content_scripted_feed")
      .on(table.studyVersionId, table.offsetMs)
      .where(sql`${table.worldId} is null and ${table.kind} = 'post'`),
    index("content_world_feed")
      .on(table.worldId, table.visibleAt)
      .where(sql`${table.worldId} is not null`),
    // A study's scripted content of every kind, which every feed, live update and post page reads
    // beside the world's own. Without it, Postgres read every row of every study to find them.
    index("content_scripted")
      .on(table.studyVersionId, table.offsetMs)
      .where(sql`${table.worldId} is null`),
    index("content_parent").on(table.parentId),
    // "chat" is a line in a stream's chat, on a live stream site (ADR 113).
    check("content_kind", inList(table.kind, ["post", "comment", "story", "message", "chat"])),
    // A message is to someone, happens in a world, and nothing else is to anyone.
    check(
      "content_message_has_recipient",
      sql`(${table.kind} = 'message') = (${table.recipientActorId} is not null)`,
    ),
    check(
      "content_message_in_world",
      sql`${table.kind} <> 'message' or ${table.worldId} is not null`,
    ),
    index("content_messages")
      .on(table.worldId, table.recipientActorId)
      .where(sql`${table.kind} = 'message'`),
    // A comment is on something, and a chat line is on its stream. Nothing else has a parent.
    check(
      "content_has_parent",
      sql`(${table.kind} in ('comment', 'chat')) = (${table.parentId} is not null)`,
    ),
    check(
      "content_timing",
      sql`(${table.worldId} is null and ${table.offsetMs} is not null and ${table.visibleAt} is null)
        or (${table.worldId} is not null and ${table.visibleAt} is not null and ${table.offsetMs} is null)`,
    ),
  ],
);

/** What scripted actors do in response to a participant's nth post or comment. */
export const scriptedReactions = pgTable(
  "scripted_reactions",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    on: text().notNull(),
    nth: integer().notNull(),
    type: text().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    afterMs: bigint("after_ms", { mode: "number" }).notNull(),
    body: text(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [
    index("scripted_reactions_trigger").on(table.studyVersionId, table.on, table.nth),
    check("scripted_reactions_on", inList(table.on, ["post", "comment", "story"])),
    check(
      "scripted_reactions_type",
      inList(table.type, [
        "read",
        "like",
        "reply",
        "up",
        "down",
        "remove",
        "warn",
        "label",
        "repost",
        "follow",
      ]),
    ),
  ],
);

/** A moderator taking down something the study wrote, at a set time after someone starts. */
export const scriptedRemovals = pgTable(
  "scripted_removals",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    contentId: uuid("content_id")
      .notNull()
      .references(() => content.id),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    offsetMs: bigint("offset_ms", { mode: "number" }).notNull(),
    reason: text(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [index("scripted_removals_version").on(table.studyVersionId)],
);

/** A vote opened in a made world for its people (ADR 122). Its state is worked out when read. */
export const worldVotes = pgTable(
  "world_votes",
  {
    id: id(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    title: text().notNull(),
    about: text(),
    items: jsonb()
      .$type<{ id: string; text: string; choices: { id: string; text: string }[] }[]>()
      .notNull(),
    only: text().array(),
    needed: integer(),
    closesAt: time("closes_at").notNull(),
    /** When it was closed by a call, before its time. */
    closedAt: time("closed_at"),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [index("world_votes_world").on(table.worldId)],
);

/** Each member's latest choice in each item of a vote. Choosing again replaces it. */
export const voteChoices = pgTable(
  "vote_choices",
  {
    voteId: uuid("vote_id")
      .notNull()
      .references(() => worldVotes.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    choiceId: text("choice_id").notNull(),
    chosenAt: time("chosen_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.voteId, table.actorId, table.itemId] })],
);

/**
 * What's due to be written in a made world for the measures to watch (ADR 120): words placed under a
 * seat's name, and the study's own items a world scheduled. Each is written once, when the world's
 * clock passes its time, unless its seat or world was paused or gone by then.
 */
export const watchedItems = pgTable(
  "watched_items",
  {
    id: id(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    /** The id it was given, which the record names it by. */
    ref: text().notNull(),
    /** `placed` under a seat's name, or the study's own `script`. */
    source: text().notNull(),
    /** Who it's written by: the seat's actor, or the cast member watched.csv names. */
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    title: text(),
    body: text().notNull(),
    /** For an item that's a comment, the post it's on. */
    parentContentId: uuid("parent_content_id").references(() => content.id, {
      onDelete: "cascade",
    }),
    /** By the world's clock. */
    at: time("at").notNull(),
    /** What was written, once it has been. */
    contentId: uuid("content_id").references(() => content.id, { onDelete: "set null" }),
    /** Why it never will be, if it won't. */
    skipped: text(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("watched_items_ref").on(table.worldId, table.ref),
    index("watched_items_due")
      .on(table.worldId, table.at)
      .where(sql`${table.contentId} is null and ${table.skipped} is null`),
    check("watched_items_source", inList(table.source, ["placed", "script"])),
  ],
);

/**
 * A study's own watched items, from watched.csv (ADR 120): words a cast member says when a world
 * schedules them. Nothing is written from these until a world does.
 */
export const watchedScripts = pgTable(
  "watched_scripts",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id, { onDelete: "cascade" }),
    /** The id the study gave it, which a world schedules it by. */
    ref: text().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    title: text(),
    body: text().notNull(),
    /** A post the study wrote, for an item that's a comment on it. */
    onContentId: uuid("on_content_id").references(() => content.id, {
      onDelete: "cascade",
    }),
  },
  (table) => [uniqueIndex("watched_scripts_ref").on(table.studyVersionId, table.ref)],
);

/** A moderator labeling something the study wrote, such as "Spam", at a set time after someone starts. */
export const scriptedLabels = pgTable(
  "scripted_labels",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    contentId: uuid("content_id")
      .notNull()
      .references(() => content.id),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    offsetMs: bigint("offset_ms", { mode: "number" }).notNull(),
    label: text().notNull(),
    /** Whether it covers what it's on until someone presses Show. */
    hides: boolean().notNull().default(false),
    reason: text(),
    /** Whether it says who gave it. */
    showsWho: boolean("shows_who").notNull().default(true),
    /** A yes-or-no question it asks, whose answer is recorded. */
    ask: text(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [index("scripted_labels_version").on(table.studyVersionId)],
);

/** What a moderator does when someone flags something. Without a content ID, it's for any flag. */
export const scriptedFlagAnswers = pgTable(
  "scripted_flag_answers",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    contentId: uuid("content_id").references(() => content.id),
    action: text().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    afterMs: bigint("after_ms", { mode: "number" }).notNull(),
    message: text(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [
    index("scripted_flag_answers_version").on(table.studyVersionId),
    check("scripted_flag_answers_action", inList(table.action, ["remove", "answer"])),
  ],
);

/** A moderator banning someone in the cast, at a set time after someone starts. */
export const scriptedBans = pgTable(
  "scripted_bans",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    bannedActorId: uuid("banned_actor_id")
      .notNull()
      .references(() => actors.id),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    offsetMs: bigint("offset_ms", { mode: "number" }).notNull(),
    reason: text(),
    /** The one space they're banned from. Without it, everywhere. */
    spaceId: uuid("space_id").references(() => spaces.id),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [index("scripted_bans_version").on(table.studyVersionId)],
);

/** What a moderator does when someone reports a person. Without someone named, it's for any report. */
export const scriptedReportAnswers = pgTable(
  "scripted_report_answers",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    reportedActorId: uuid("reported_actor_id").references(() => actors.id),
    action: text().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    afterMs: bigint("after_ms", { mode: "number" }).notNull(),
    message: text(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [
    index("scripted_report_answers_version").on(table.studyVersionId),
    check("scripted_report_answers_action", inList(table.action, ["answer", "ban"])),
  ],
);

/** Words in what a participant writes bringing a moderator's response. */
export const scriptedAutoRules = pgTable(
  "scripted_auto_rules",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    /** Its ID in the study, which records use. */
    ref: text().notNull(),
    on: text().notNull(),
    match: text().notNull(),
    action: text().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    afterMs: bigint("after_ms", { mode: "number" }).notNull(),
    message: text(),
    holdOutcome: text("hold_outcome"),
    /** Its order in the study. The first that matches applies. */
    position: integer().notNull(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [
    index("scripted_auto_rules_version").on(table.studyVersionId),
    check("scripted_auto_rules_on", inList(table.on, ["post", "comment", "both"])),
    check(
      "scripted_auto_rules_action",
      inList(table.action, ["confirm", "remove", "warn", "hold"]),
    ),
  ],
);

/** What a moderator says to an appeal. */
export const scriptedAppealAnswers = pgTable(
  "scripted_appeal_answers",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    action: text().notNull(),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    afterMs: bigint("after_ms", { mode: "number" }).notNull(),
    message: text(),
    position: integer().notNull(),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [
    index("scripted_appeal_answers_version").on(table.studyVersionId),
    check("scripted_appeal_answers_action", inList(table.action, ["uphold", "restore"])),
  ],
);

/** A note on a post, as if readers had added context, from a set time. */
export const scriptedContextNotes = pgTable(
  "scripted_context_notes",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    /** Its ID in the study, which records use. */
    ref: text().notNull(),
    contentId: uuid("content_id")
      .notNull()
      .references(() => content.id),
    body: text().notNull(),
    offsetMs: bigint("offset_ms", { mode: "number" }).notNull(),
    baseHelpful: integer("base_helpful").notNull().default(0),
    baseNotHelpful: integer("base_not_helpful").notNull().default(0),
    conditions: text().array().notNull().default(sql`'{}'`),
    class: text(),
  },
  (table) => [index("scripted_context_notes_version").on(table.studyVersionId)],
);

/** Append-only. See docs/adr/0006-append-only-event-log.md. */
export const events = pgTable(
  "events",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    type: text().notNull(),
    schemaVersion: smallint("schema_version").notNull().default(1),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id),
    participantId: uuid("participant_id").references(() => participants.id),
    /** The participant's condition at that moment, which can change in adaptive designs. */
    conditionId: uuid("condition_id").references(() => conditions.id),
    actorId: uuid("actor_id").references(() => actors.id),
    source: text().notNull(),
    targetContentId: uuid("target_content_id").references(() => content.id),
    targetActorId: uuid("target_actor_id").references(() => actors.id),
    payload: jsonb().notNull().default({}),
    /** Generated by the browser per action, so a retried request isn't counted twice. */
    clientEventId: uuid("client_event_id"),
    occurredAt: time("occurred_at").notNull(),
    recordedAt: time("recorded_at").notNull().defaultNow(),
    /**
     * In a world made on request, the event's place in that world's record (ADR 111). The database
     * numbers it as it's saved, one at a time for each world, so a later number is never saved
     * before an earlier one and a reader holding a cursor can't miss an event. Empty elsewhere.
     */
    recordSeq: bigint("record_seq", { mode: "number" }),
  },
  (table) => [
    unique().on(table.worldId, table.clientEventId),
    index("events_world").on(table.worldId, table.id),
    index("events_world_record")
      .on(table.worldId, table.recordSeq)
      .where(sql`${table.recordSeq} is not null`),
    index("events_participant").on(table.participantId, table.id),
    index("events_version_type").on(table.studyVersionId, table.type, table.id),
    check(
      "events_source",
      inList(table.source, ["participant", "script", "llm", "researcher", "system", "outside"]),
    ),
  ],
);

/**
 * What each person currently has done to content, so feeds can be drawn quickly. The history is in
 * `events`. A row is written in the same transaction as its event, and exports never read this.
 */
export const contentInteractions = pgTable(
  "content_interactions",
  {
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    contentId: uuid("content_id")
      .notNull()
      .references(() => content.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    /** With the kind `poll`, which option they chose. The key allows one row, so one choice. */
    pollOption: integer("poll_option"),
  },
  (table) => [
    primaryKey({ columns: [table.worldId, table.actorId, table.contentId, table.kind] }),
    check(
      "content_interactions_kind",
      inList(table.kind, [
        "like",
        "up",
        "down",
        "flag",
        "view",
        "save",
        "hide",
        "poll",
        "note_helpful",
        "note_not_helpful",
        "mute_thread",
      ]),
    ),
  ],
);

/** The same idea as content_interactions, for what someone has done to another actor. */
export const actorRelations = pgTable(
  "actor_relations",
  {
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    targetActorId: uuid("target_actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    kind: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.worldId, table.actorId, table.targetActorId, table.kind] }),
    check(
      "actor_relations_kind",
      inList(table.kind, ["follow", "block", "report", "mute", "closeFriend"]),
    ),
  ],
);

/**
 * A record of each study deleted for good, kept after the study is gone. Only a study that never had
 * real participants can be deleted. See ADR 58.
 */
export const studyDeletions = pgTable("study_deletions", {
  id: id(),
  /** Not a reference, since the study no longer exists. */
  studyId: uuid("study_id").notNull(),
  slug: text().notNull(),
  title: text().notNull(),
  requestedBy: text("requested_by").notNull(),
  deletedAt: time("deleted_at").notNull().defaultNow(),
});

/**
 * Each time a version's scenario tests ran on the server, and what came of them. The test
 * participants are deleted after each run, so this is all that's left of one. See ADR 57.
 */
export const scenarioRuns = pgTable("scenario_runs", {
  id: id(),
  studyVersionId: uuid("study_version_id")
    .notNull()
    .references(() => studyVersions.id),
  status: text({ enum: ["running", "passed", "failed", "error"] }).notNull(),
  /** Each scenario's name, whether it passed, and what wasn't as expected. */
  results: jsonb().notNull().default([]),
  /** Who started it, by name, or "saving a version" when it ran by itself. */
  startedBy: text("started_by").notNull(),
  startedAt: time("started_at").notNull().defaultNow(),
  finishedAt: time("finished_at"),
});

/**
 * Each time simulated participants went through a version on the server, and the report on what
 * happened to them. Like scenario tests, the participants are deleted afterwards. Runs go with
 * their version, so deleting a study doesn't have to list them. See ADR 59.
 */
export const simulationRuns = pgTable("simulation_runs", {
  id: id(),
  studyVersionId: uuid("study_version_id")
    .notNull()
    .references(() => studyVersions.id, { onDelete: "cascade" }),
  status: text({ enum: ["running", "done", "error"] }).notNull(),
  /** How many participants, and the seed their choices came from, so a run can be repeated. */
  settings: jsonb().notNull(),
  /** The report: how often each beat happened in each condition, and what went wrong. */
  report: jsonb(),
  startedBy: text("started_by").notNull(),
  startedAt: time("started_at").notNull().defaultNow(),
  finishedAt: time("finished_at"),
});

/**
 * An agent working on a draft for a researcher, from "Draft from a brief" in the builder: what it was
 * asked, each step it took, and what it said at the end. See ADR 65.
 */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: id(),
    draftId: uuid("draft_id")
      .notNull()
      .references(() => studyDrafts.id, { onDelete: "cascade" }),
    /** What the researcher asked for. */
    brief: text().notNull(),
    status: text({ enum: ["running", "done", "error"] }).notNull(),
    model: text().notNull(),
    budgetUsd: numeric("budget_usd", { mode: "number" }).notNull(),
    costUsd: numeric("cost_usd", { mode: "number" }).notNull().default(0),
    /** Each tool it used, and what came back, in order. */
    steps: jsonb().notNull().default([]),
    /** What it said at the end: what it did, and what it recommends. */
    summary: text(),
    /** Why it stopped: it finished, reached its budget or step limit, or declined. */
    stopped: text(),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => researchers.id),
    startedAt: time("started_at").notNull().defaultNow(),
    finishedAt: time("finished_at"),
  },
  (table) => [index("agent_runs_draft").on(table.draftId)],
);

/**
 * A video a lab's researcher uploaded in the builder, and its size, to count toward the lab's limit
 * (ADR 100). The file itself is stored once by its contents, whoever uploads it, so each lab that
 * uploads it gets a row of its own.
 */
export const teamVideos = pgTable(
  "team_videos",
  {
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    /** Its key in storage, such as media/<checksum>.mp4. */
    key: text().notNull(),
    bytes: bigint({ mode: "number" }).notNull(),
    uploadedBy: uuid("uploaded_by").references(() => researchers.id, { onDelete: "set null" }),
    uploadedAt: time("uploaded_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.key] })],
);

/**
 * A community drafted by a model for a researcher to review, from the builder's Community page:
 * what they asked for, how far it's got, and what it cost. What it wrote is ordinary draft posts and
 * comments, each with this run's id in its provenance. See ADR 99.
 */
export const communityRuns = pgTable(
  "community_runs",
  {
    id: id(),
    draftId: uuid("draft_id")
      .notNull()
      .references(() => studyDrafts.id, { onDelete: "cascade" }),
    /** What the researcher asked for: the brief, the cast, how busy, which days, and conditions. */
    request: jsonb().notNull(),
    status: text({ enum: ["running", "done", "error"] }).notNull(),
    model: text().notNull(),
    costUsd: numeric("cost_usd", { mode: "number" }).notNull().default(0),
    /** Days written of how many, posts and replies added, and lines the check left out. */
    progress: jsonb().notNull().default({}),
    /** Why it stopped, if it didn't finish. */
    error: text(),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => researchers.id),
    startedAt: time("started_at").notNull().defaultNow(),
    finishedAt: time("finished_at"),
  },
  (table) => [index("community_runs_draft").on(table.draftId)],
);

/**
 * A day of a live community (ADR 102): written while the study runs, for one condition, or for all
 * of them when `condition` is empty. The row is made as writing starts, so only one server writes
 * a day. `written` keeps what the model wrote and the check allowed, whether or not it's been
 * published as content yet.
 */
export const communityDays = pgTable(
  "community_days",
  {
    id: id(),
    studyVersionId: uuid("study_version_id")
      .notNull()
      .references(() => studyVersions.id, { onDelete: "cascade" }),
    /**
     * Which community it's a day of: a condition's key, or empty for every condition. For one
     * participant's own (ADR 103) it's "world:" and their world's ID, and `worldId` is set.
     */
    condition: text().notNull().default(""),
    /** Whose own community it is. It goes with their world if they withdraw. */
    worldId: uuid("world_id").references(() => worlds.id, { onDelete: "cascade" }),
    /** The day, from the participant's arrival: 0 is their first, and -1 the day before. */
    day: integer().notNull(),
    /** Held waits for a researcher. Skipped was turned down, and is never shown. */
    status: text({ enum: ["writing", "held", "published", "skipped", "error"] }).notNull(),
    written: jsonb().notNull().default([]),
    /** In a participant's own community, what the cast says under the participant's posts. */
    answers: jsonb().notNull().default([]),
    /** Lines the check left out. */
    dropped: integer().notNull().default(0),
    model: text().notNull().default(""),
    costUsd: numeric("cost_usd", { mode: "number" }).notNull().default(0),
    error: text(),
    /** Who approved or skipped a held day. */
    decidedBy: uuid("decided_by").references(() => researchers.id),
    startedAt: time("started_at").notNull().defaultNow(),
    finishedAt: time("finished_at"),
    publishedAt: time("published_at"),
    /** Posts a researcher took back out, by their place in `written`. */
    removed: integer().array().notNull().default(sql`'{}'`),
  },
  (table) => [
    unique().on(table.studyVersionId, table.condition, table.day),
    index("community_days_world").on(table.worldId),
  ],
);

/**
 * Which days of a live community have been put into which worlds. A saved version never changes,
 * so a day's posts are copied into each participant's world as they reach it, and this is what
 * stops them being copied twice.
 */
export const communityDayWorlds = pgTable(
  "community_day_worlds",
  {
    dayId: uuid("day_id")
      .notNull()
      .references(() => communityDays.id, { onDelete: "cascade" }),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    at: time("at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.dayId, table.worldId] })],
);

/**
 * Each time Christof, the director, considers a beat in a participant's world: what set it off,
 * when it's due, and then whether it happened and why not. It's the decision trace for beats, and
 * goes with the world on withdrawal. A beat waits as `pending` until it's due, and is decided then,
 * when someone next loads anything, so nothing has to run in the background. See ADR 51.
 */
export const beatRuns = pgTable(
  "beat_runs",
  {
    id: id(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    /** The beat, by its id in beats.yaml. */
    beat: text().notNull(),
    /** Which time this beat has run in this world, from 0, since a beat can have a limit. */
    run: integer().notNull(),
    /**
     * pending until it's due, then fired or skipped. A beat that needs a researcher's approval waits
     * as awaiting in between, with its draft in `writing`.
     */
    status: text().notNull(),
    /** What set it off: a time, something the participant did, or another beat. */
    trigger: jsonb().notNull(),
    triggeredAt: timestamp("triggered_at", { withTimezone: true }).notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    /** Why it didn't happen, in plain language. */
    reason: text(),
    /** Who did it, and what it made or acted on. */
    actorId: uuid("actor_id").references(() => actors.id, { onDelete: "cascade" }),
    contentId: uuid("content_id").references(() => content.id, { onDelete: "cascade" }),
    targetContentId: uuid("target_content_id").references(() => content.id, {
      onDelete: "cascade",
    }),
    /**
     * How the words were chosen, for a beat that improvises: the prompt, the model, what it wrote,
     * the check, and what it cost, or why the fallback line was used instead.
     */
    writing: jsonb(),
    /**
     * In a shared world, the participant this run is for: whoever set it off, or each participant
     * for a beat that happens for everyone. Empty for one that happens once for the world, and in a
     * world of one. See ADR 67.
     */
    forActorId: uuid("for_actor_id").references(() => actors.id, { onDelete: "cascade" }),
  },
  (table) => [
    unique("beat_runs_once")
      .on(table.worldId, table.beat, table.forActorId, table.run)
      .nullsNotDistinct(),
    index("beat_runs_due").on(table.worldId, table.status, table.dueAt),
    check("beat_runs_status", inList(table.status, ["pending", "awaiting", "fired", "skipped"])),
  ],
);

/**
 * What a beat asked a participant in the feed, and what they said (ADR 89). One row for each time a
 * beat asks. It hangs from the beat's run, so it goes when the run does: with the world, or with
 * the participant's own runs when they withdraw from a shared world.
 *
 * The questions are copied here as they were asked, so an answer can be read beside its question
 * whatever a later version of the study says.
 */
export const beatAsks = pgTable(
  "beat_asks",
  {
    id: id(),
    beatRunId: uuid("beat_run_id")
      .notNull()
      .references(() => beatRuns.id, { onDelete: "cascade" }),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    /** The participant who's asked. */
    recipientActorId: uuid("recipient_actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    /** The beat, by its id in beats.yaml. */
    beat: text().notNull(),
    title: text(),
    questions: jsonb().notNull(),
    /** Whether it stays on their screen until they answer. */
    required: boolean().notNull().default(false),
    /** When it appears. Like everything a beat does, it shows from then on. */
    dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
    /** When they put it aside without answering. */
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    /** Each question's id with what they chose or wrote. */
    answers: jsonb(),
    /** From when it was on their screen to when they answered or put it aside, by their device. */
    tookMs: integer("took_ms"),
  },
  (table) => [
    unique("beat_asks_once").on(table.beatRunId),
    index("beat_asks_waiting").on(table.worldId, table.recipientActorId, table.dueAt),
  ],
);

/**
 * Scripted reactions to a participant, with when they come due. Notifications and like counts only
 * count ones that are due, so this needs no background worker.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    recipientActorId: uuid("recipient_actor_id")
      .notNull()
      .references(() => actors.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id")
      .notNull()
      .references(() => actors.id),
    type: text().notNull(),
    /** The post or comment this is about. Without it, it's about a person someone reported. */
    targetContentId: uuid("target_content_id").references(() => content.id, {
      onDelete: "cascade",
    }),
    /** The person someone reported, who this answers about. */
    targetActorId: uuid("target_actor_id").references(() => actors.id, { onDelete: "cascade" }),
    /** For a reply, the comment that holds its text. */
    replyContentId: uuid("reply_content_id").references(() => content.id, { onDelete: "cascade" }),
    /** For a removal, the reason the moderator gave, if any. For a warning, what it says. */
    reason: text(),
    /**
     * For moderation in a stream's chat (ADR 114): how long a timeout lasts, how long a pin stays
     * if it has an end, or the gap slow mode asks for.
     */
    amountMs: bigint("amount_ms", { mode: "number" }),
    /** For a warning, when they pressed its button. */
    acknowledgedAt: time("acknowledged_at"),
    dueAt: time("due_at").notNull(),
    /** When it was sent to their phone as a push notification, in the app. */
    pushedAt: time("pushed_at"),
  },
  (table) => [
    index("notifications_recipient").on(table.worldId, table.recipientActorId, table.dueAt),
    check(
      "notifications_type",
      inList(table.type, [
        "read",
        "like",
        "reply",
        "up",
        "down",
        "remove",
        "warn",
        "label",
        "answer",
        "ban",
        "hold",
        "approve",
        "uphold",
        "restore",
        "repost",
        "follow",
        "tag",
        // Moderation in a stream's chat (ADR 114).
        "timeout",
        "pin",
        "slow",
      ]),
    ),
    check(
      "notifications_about_something",
      sql`${table.targetContentId} is not null or ${table.targetActorId} is not null`,
    ),
  ],
);

/** What each viewer was actually shown, in order. */
export const feedImpressions = pgTable(
  "feed_impressions",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id),
    viewerActorId: uuid("viewer_actor_id")
      .notNull()
      .references(() => actors.id),
    conditionId: uuid("condition_id").references(() => conditions.id),
    /** Where this was shown, such as the feed or someone's profile. */
    surface: text().notNull().default("feed"),
    /** On a space's page, which space. */
    spaceId: uuid("space_id").references(() => spaces.id),
    /** The order this person chose, where a study allows that. Null is the study's own. */
    sort: text(),
    ranker: text().notNull(),
    rankerVersion: text("ranker_version").notNull(),
    /** What ordered the comments, and which version. */
    commentOrder: text("comment_order"),
    commentOrderVersion: text("comment_order_version"),
    /** The comment order this person chose, where a study allows that. Null is the study's own. */
    commentSort: text("comment_sort"),
    /** The seed used for this order, so it can be reproduced. */
    seed: bigint({ mode: "number" }),
    items: jsonb().notNull(),
    /** On a platform with karma, the number shown for each author. The participant is "viewer". */
    karmaShown: jsonb("karma_shown").$type<Record<string, number>>(),
    /**
     * In a shared world, whose reactions the counts shown included: `everyone` or `own` (ADR 119).
     * Null in a world of one.
     */
    reactions: text(),
    fallbackUsed: boolean("fallback_used").notNull().default(false),
    shownAt: time("shown_at").notNull().defaultNow(),
  },
  (table) => [index("feed_impressions_world").on(table.worldId, table.id)],
);

/**
 * A participant's signed-in sessions. Only a hash of the token is stored, so reading this table
 * doesn't let anyone sign in as a participant.
 */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    createdAt: time("created_at").notNull().defaultNow(),
    expiresAt: time("expires_at").notNull(),
    /**
     * In the app, where to send push notifications, from Expo, and since when. It goes with the
     * session, so withdrawing removes it. See ADR 66.
     */
    pushToken: text("push_token"),
    pushPlatform: text("push_platform", { enum: ["ios", "android"] }),
    pushSince: time("push_since"),
  },
  (table) => [index("sessions_participant").on(table.participantId)],
);

/**
 * What a participant chose on the site's settings pages, such as turning off notifications for
 * likes (ADR 130). One row per setting they changed, with its latest value, a switch's `true` or
 * `false` or a choice's words. A setting with no row has the page's default. The choices change
 * nothing else on the site; each change is also recorded as `site_page.setting_changed`. It goes
 * when its participant does, so a withdrawal needs nothing more.
 */
export const siteSettingChoices = pgTable(
  "site_setting_choices",
  {
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    page: text().notNull(),
    setting: text().notNull(),
    value: jsonb().$type<boolean | string>().notNull(),
    changedAt: time("changed_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.participantId, table.page, table.setting] })],
);

/**
 * Recruitment IDs that can't enter a study again, because that person withdrew. Stores a hash, per
 * study, so it can't be read back, doesn't link to the deleted data, and doesn't connect a person
 * across studies. They can still join a different study.
 */
export const excludedEntries = pgTable(
  "excluded_entries",
  {
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    idHash: text("id_hash").notNull(),
  },
  (table) => [primaryKey({ columns: [table.studyId, table.idHash] })],
);

/** Each time someone downloaded a study's data, and whether it could identify people. */
export const studyExports = pgTable(
  "study_exports",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    by: text().notNull(),
    includedRecruitmentIds: boolean("included_recruitment_ids").notNull().default(false),
    /** What was taken: the data, or the photos participants uploaded. */
    contents: text().notNull().default("data"),
    at: time("at").notNull().defaultNow(),
  },
  (table) => [index("study_exports_study").on(table.studyId, table.id)],
);

/** Each time a study was launched or closed to new participants, and by whom. */
export const studyLaunches = pgTable(
  "study_launches",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    /** Empty when this closed the study. */
    versionId: uuid("version_id").references(() => studyVersions.id),
    action: text().notNull(),
    by: text().notNull(),
    at: time("at").notNull().defaultNow(),
  },
  (table) => [
    index("study_launches_study").on(table.studyId, table.id),
    check("study_launches_action", inList(table.action, ["launch", "stop"])),
  ],
);

/**
 * A cast and a feed's worth of content to start a study from. It's copied into a study, and never
 * changes after it's saved, so a study can't be affected by anything that happens to a pack later.
 */
export const contentPacks = pgTable(
  "content_packs",
  {
    id: id(),
    /** Empty means it's available to every team on this server. */
    teamId: uuid("team_id").references(() => teams.id),
    name: text().notNull(),
    description: text().notNull().default(""),
    contents: jsonb().notNull(),
    /** Counts and a few images, to list packs without reading all their contents. */
    summary: jsonb().notNull(),
    contentHash: text("content_hash").notNull(),
    createdBy: uuid("created_by").references(() => researchers.id),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [index("content_packs_team").on(table.teamId)],
);

/**
 * A study a lab has published for others on this Truman to copy (ADR 92). It's a replication
 * bundle (ADR 91), kept as its own file, so it stays as published whatever happens to the study it
 * came from. On a hosted Truman it's listed once an operator has looked at it.
 */
export const libraryStudies = pgTable(
  "library_studies",
  {
    id: id(),
    /** The lab that published it. */
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id),
    title: text().notNull(),
    /** What the study tests, in a few sentences, for someone deciding whether to copy it. */
    summary: text().notNull(),
    /** The paper it's from, as a citation or a link. */
    paper: text().notNull().default(""),
    /** What others may do with it, such as "CC BY 4.0". */
    license: text().notNull(),
    /** The bundle's zip file, in storage. */
    bundleKey: text("bundle_key").notNull(),
    /** The version's content hash, so the same version isn't published twice by a lab. */
    contentHash: text("content_hash").notNull(),
    /** The kind of site, its conditions, some counts, and a few pictures, to list it by. */
    about: jsonb().notNull(),
    /** waiting for an operator, listed, or removed. */
    status: text().notNull(),
    /**
     * Whether its lab lets anyone read it and download it, without an account, on a public page
     * (ADR 93). Only once it's listed.
     */
    open: boolean().notNull().default(false),
    publishedBy: text("published_by").notNull(),
    publishedAt: time("published_at").notNull().defaultNow(),
    decidedBy: text("decided_by"),
    decidedAt: time("decided_at"),
  },
  (table) => [
    unique("library_studies_once").on(table.teamId, table.contentHash),
    index("library_studies_status").on(table.status),
    check("library_studies_status", inList(table.status, ["waiting", "listed", "removed"])),
  ],
);

/** A version of a study being worked on. A study has at most one open at a time. */
export const studyDrafts = pgTable(
  "study_drafts",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    basedOnVersionId: uuid("based_on_version_id").references(() => studyVersions.id),
    settings: jsonb().notNull(),
    pages: jsonb().notNull().default({}),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => researchers.id),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
    /** When it was saved as a version. After that it can't be edited. */
    closedAt: time("closed_at"),
    frozenVersionId: uuid("frozen_version_id").references(() => studyVersions.id),
  },
  (table) => [
    uniqueIndex("study_drafts_one_open").on(table.studyId).where(sql`${table.closedAt} is null`),
  ],
);

/**
 * One actor, post, comment, reaction, or section of settings in a draft, saved on its own so several people can work at
 * once without conflicting.
 */
export const draftItems = pgTable(
  "draft_items",
  {
    id: id(),
    draftId: uuid("draft_id")
      .notNull()
      .references(() => studyDrafts.id),
    kind: text().notNull(),
    data: jsonb().notNull(),
    /** Where it came from. Written from the start, since it can't be reconstructed later. */
    provenance: jsonb().notNull(),
    position: integer().notNull().default(0),
    revision: integer().notNull().default(1),
    updatedBy: uuid("updated_by").references(() => researchers.id),
    updatedAt: time("updated_at").notNull().defaultNow(),
    /** Removed items stay, so they can be restored. */
    deletedAt: time("deleted_at"),
  },
  (table) => [
    index("draft_items_draft").on(table.draftId, table.kind),
    check(
      "draft_items_kind",
      inList(table.kind, [
        "actor",
        "post",
        "comment",
        "reaction",
        "removal",
        "watched",
        "label",
        "flagAnswer",
        "ban",
        "reportAnswer",
        "autoRule",
        "appealAnswer",
        "contextNote",
        "chat",
        "story",
        "previewItem",
        "setting",
        "space",
      ]),
    ),
  ],
);

/** Every change to a draft item: who, when, and what it became. */
export const draftItemHistory = pgTable(
  "draft_item_history",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    itemId: uuid("item_id").notNull(),
    draftId: uuid("draft_id")
      .notNull()
      .references(() => studyDrafts.id),
    /** What one action changed together, like a post and the comments moved with it. */
    changeId: uuid("change_id").notNull().default(sql`uuidv7()`),
    revision: integer().notNull(),
    action: text().notNull(),
    data: jsonb().notNull(),
    /** What it was before, so this can be undone. */
    previousData: jsonb("previous_data"),
    /** The change that undid this one. */
    undoneBy: uuid("undone_by"),
    researcherId: uuid("researcher_id")
      .notNull()
      .references(() => researchers.id),
    at: time("at").notNull().defaultNow(),
  },
  (table) => [index("draft_item_history_item").on(table.itemId, table.id)],
);

/** Who has a draft open right now, and what they're editing. */
export const draftPresence = pgTable(
  "draft_presence",
  {
    draftId: uuid("draft_id")
      .notNull()
      .references(() => studyDrafts.id, { onDelete: "cascade" }),
    researcherId: uuid("researcher_id")
      .notNull()
      .references(() => researchers.id, { onDelete: "cascade" }),
    itemId: uuid("item_id"),
    /** The section of settings they're editing, if any. */
    section: text(),
    lastSeen: time("last_seen").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.draftId, table.researcherId] })],
);

/** A record that a participant's data was deleted. Holds no data about what was deleted. */
export const dataDeletions = pgTable("data_deletions", {
  id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  participantId: uuid("participant_id").notNull(),
  /** Which study, so reports can say how many people declined or withdrew. */
  studyId: uuid("study_id").references(() => studies.id),
  reason: text().notNull(),
  requestedBy: text("requested_by").notNull(),
  eventsDeleted: integer("events_deleted").notNull(),
  deletedAt: time("deleted_at").notNull().defaultNow(),
});

/**
 * One researcher's Prolific token, encrypted. It's theirs rather than the team's, so Prolific
 * decides what each person can do (ADR 17).
 */
export const prolificConnections = pgTable("prolific_connections", {
  researcherId: uuid("researcher_id")
    .primaryKey()
    .references(() => researchers.id, { onDelete: "cascade" }),
  tokenEncrypted: text("token_encrypted").notNull(),
  connectedAt: time("connected_at").notNull().defaultNow(),
});

/** The Prolific study a study recruits through. Participants' submissions stay on Prolific. */
export const prolificLinks = pgTable(
  "prolific_links",
  {
    studyId: uuid("study_id")
      .primaryKey()
      .references(() => studies.id),
    prolificStudyId: text("prolific_study_id").notNull(),
    reviewMode: text("review_mode").notNull(),
    /** finished, declined, and for automatic review, needsReview. */
    codes: jsonb().notNull(),
    /** What's expected of someone before they're approved. */
    rules: jsonb().notNull().default({}),
    createdBy: text("created_by").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    /**
     * Reminders to come back (ADR 90): a message through Prolific to anyone who's part way through
     * and hasn't visited for this many hours. Empty for none.
     */
    remindAfterHours: integer("remind_after_hours"),
    /** What it says. "{link}" becomes their own way back in. */
    remindMessage: text("remind_message"),
    /**
     * Whose Prolific connection sends them: whoever turned them on. If that researcher goes, the
     * reminders stop, since nobody's token is left to send them with.
     */
    remindBy: uuid("remind_by").references(() => researchers.id, { onDelete: "set null" }),
  },
  (table) => [
    check("prolific_links_review_mode", inList(table.reviewMode, ["manual", "automatic"])),
  ],
);

/**
 * A reminder sent to a participant, and on which day, so nobody gets two in a day whoever or
 * whatever sends them (ADR 90). It goes with the participant.
 */
export const remindersSent = pgTable(
  "reminders_sent",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    /** The day, in UTC, as 2026-11-16. */
    sentOn: text("sent_on").notNull(),
    sentAt: time("sent_at").notNull().defaultNow(),
    /** A researcher's email, or "the schedule". */
    by: text().notNull(),
  },
  (table) => [unique("reminders_sent_once_a_day").on(table.participantId, table.sentOn)],
);

/**
 * A bonus set up on Prolific. Paying twice pays people twice, so `paying_at` is claimed before the
 * call to pay, and a payment that may have gone through can never be repeated from here.
 */
export const prolificBonuses = pgTable(
  "prolific_bonuses",
  {
    id: text().primaryKey(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    people: integer().notNull(),
    totalAmount: integer("total_amount").notNull(),
    createdBy: text("created_by").notNull(),
    payingAt: time("paying_at"),
    paidBy: text("paid_by"),
  },
  (table) => [index("prolific_bonuses_study").on(table.studyId)],
);

/** Each thing someone did on Prolific from here that touches people or money. */
export const prolificActions = pgTable(
  "prolific_actions",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id),
    by: text().notNull(),
    action: text().notNull(),
    people: integer(),
    /** In the smallest unit of the currency, as Prolific reported it. */
    amount: integer(),
    at: time("at").notNull().defaultNow(),
  },
  (table) => [
    index("prolific_actions_study").on(table.studyId, table.id),
    check(
      "prolific_actions_action",
      inList(table.action, [
        "created draft",
        "approved",
        "paid bonus",
        "unlinked",
        "sent reminders",
        "turned reminders on",
        "turned reminders off",
      ]),
    ),
  ],
);

/**
 * Every call to a model, and what it cost, so each team's use can be counted and its starter
 * budget kept to. `paidBy` says whose key it used: the lab's own, or the host's. ADR 71.
 */
export const aiSpending = pgTable(
  "ai_spending",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    teamId: uuid("team_id").references(() => teams.id),
    studyId: uuid("study_id").references(() => studies.id, { onDelete: "set null" }),
    /** What it was for: write, check, choose, rehearse, act, or agent. */
    purpose: text().notNull(),
    model: text().notNull(),
    costUsd: numeric("cost_usd", { mode: "number" }).notNull(),
    paidBy: text("paid_by").notNull(),
    at: time("at").notNull().defaultNow(),
  },
  (table) => [
    index("ai_spending_team").on(table.teamId, table.paidBy),
    check("ai_spending_paid_by", inList(table.paidBy, ["lab", "host"])),
  ],
);

/**
 * A link emailed to someone: to reset their password, or to join a team. Only a hash of its token
 * is kept, it works once, and it runs out. ADR 72.
 */
export const researcherLinks = pgTable(
  "researcher_links",
  {
    id: id(),
    kind: text().notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** Who it was sent to, in lowercase. */
    email: text().notNull(),
    /** For a reset, whose password it resets. */
    researcherId: uuid("researcher_id").references(() => researchers.id, { onDelete: "cascade" }),
    /** For an invitation, the team and the role they'd have. */
    teamId: uuid("team_id").references(() => teams.id),
    role: text(),
    createdBy: uuid("created_by").references(() => researchers.id, { onDelete: "set null" }),
    createdAt: time("created_at").notNull().defaultNow(),
    expiresAt: time("expires_at").notNull(),
    usedAt: time("used_at"),
  },
  (table) => [
    check("researcher_links_kind", inList(table.kind, ["reset", "invite"])),
    check(
      "researcher_links_role",
      sql`${table.role} is null or ${table.role} in ('owner', 'editor', 'viewer')`,
    ),
  ],
);

/**
 * Requests counted for a rate limit, per minute (or the limit's window), shared by every copy of the
 * API so a limit holds however many run (ADR 123). The key, an address or an address and an email,
 * is kept only as a hash, and rows are deleted once their window is an hour old.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    /** Which limit: entry, login, login-address, or commons. */
    name: text().notNull(),
    /** A SHA-256 hash of what's counted, never the address or email itself. */
    keyHash: text("key_hash").notNull(),
    windowStart: time("window_start").notNull(),
    count: integer().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.name, table.keyHash, table.windowStart] }),
    index("rate_limits_window").on(table.windowStart),
  ],
);
