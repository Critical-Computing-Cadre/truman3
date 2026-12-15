import {
  ACCENT_PATTERN,
  flairSchema,
  linkSchema,
  MAX_ATTACHMENTS,
  MAX_LABEL_LENGTH,
  MAX_PLACE_LENGTH,
  MAX_RULE_MATCH_LENGTH,
  MAX_TITLE_LENGTH,
  PIN_PLACES,
  POST_TAGS,
  pollSchema,
  streamSchema,
  videoDetailsSchema,
} from "@truman3/core";
import { z } from "zod";

const targeting = {
  conditions: z.array(z.string()).default([]),
  class: z.string().optional(),
};

/** What each kind of item holds. Items point at each other by item ID, so renaming breaks nothing. */
export const itemDataSchemas = {
  actor: z.strictObject({
    username: z.string().min(1),
    name: z.string().min(1),
    gender: z.string().optional(),
    age: z.number().int().nonnegative().optional(),
    location: z.string().optional(),
    bio: z.string().optional(),
    picture: z.string().optional(),
    /** A different picture in some conditions, by condition key. */
    conditionPictures: z.record(z.string(), z.string()).optional(),
    banner: z.string().optional(),
    moderator: z.boolean().optional(),
    karma: z.number().int().optional(),
    followers: z.number().int().nonnegative().optional(),
    following: z.number().int().nonnegative().optional(),
    startsFollowed: z.union([z.boolean(), z.array(z.string())]).optional(),
    badge: z.string().min(1).max(40).optional(),
    suggested: z.boolean().optional(),
    /** The flair they show in each space, by the space's item ID. */
    spaceFlair: z.record(z.uuid(), z.string()).optional(),
    ...targeting,
  }),
  space: z.strictObject({
    key: z.string().min(1),
    name: z.string().min(1),
    description: z.string().optional(),
    rules: z.string().optional(),
    picture: z.string().optional(),
    banner: z.string().optional(),
    accent: z.string().regex(ACCENT_PATTERN).optional(),
    startsJoined: z.boolean().default(true),
    members: z.number().int().nonnegative().optional(),
    postFlair: z.array(flairSchema).optional(),
    userFlair: z.array(flairSchema).optional(),
    requirePostFlair: z.boolean().optional(),
    ...targeting,
  }),
  post: z.strictObject({
    ref: z.string().min(1),
    title: z.string().min(1).max(MAX_TITLE_LENGTH).optional(),
    body: z.string(),
    pictures: z.array(z.string()).max(MAX_ATTACHMENTS).optional(),
    /** Its video, stored, in place of pictures (ADR 94). */
    video: z
      .strictObject({
        key: z.string(),
        poster: z.string().optional(),
        captions: z.string().optional(),
        ...videoDetailsSchema.shape,
      })
      .optional(),
    actorId: z.uuid(),
    /** The one space it belongs to. */
    spaceId: z.uuid().optional(),
    link: linkSchema.optional(),
    pinnedOn: z.array(z.enum(PIN_PLACES)).optional(),
    locked: z.boolean().optional(),
    tags: z.array(z.enum(POST_TAGS)).optional(),
    poll: pollSchema.optional(),
    flair: z.string().min(1).optional(),
    /** The post this was crossposted from. */
    crosspostOfId: z.uuid().optional(),
    /** The post this passes along, or quotes. */
    repostOfId: z.uuid().optional(),
    quoteOfId: z.uuid().optional(),
    reposts: z.number().int().nonnegative().optional(),
    quotes: z.number().int().nonnegative().optional(),
    ad: z.string().min(1).max(40).optional(),
    adWhy: z.string().min(1).max(500).optional(),
    preroll: z.enum(["always", "never"]).optional(),
    /** Makes it a stream on a live stream site (ADR 112). */
    stream: streamSchema.optional(),
    likedById: z.uuid().optional(),
    place: z.string().min(1).max(MAX_PLACE_LENGTH).optional(),
    /** People in the cast tagged in it. */
    taggedIds: z.array(z.uuid()).optional(),
    /** Whether it tags whoever is taking part. */
    tagsParticipant: z.boolean().optional(),
    views: z.number().int().nonnegative().optional(),
    timeMs: z.number().int(),
    likes: z.number().int().nonnegative(),
    ups: z.number().int().nonnegative().optional(),
    downs: z.number().int().nonnegative().optional(),
    ...targeting,
  }),
  comment: z.strictObject({
    ref: z.string().min(1),
    body: z.string().min(1),
    actorId: z.uuid(),
    postId: z.uuid(),
    /** The comment this replies to, if it isn't directly on the post. */
    replyToId: z.uuid().optional(),
    timeMs: z.number().int(),
    likes: z.number().int().nonnegative(),
    ups: z.number().int().nonnegative().optional(),
    downs: z.number().int().nonnegative().optional(),
    ...targeting,
  }),
  reaction: z.strictObject({
    on: z.enum(["post", "comment", "story"]),
    nth: z.number().int().nonnegative(),
    type: z.enum([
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
    actorId: z.uuid(),
    afterMs: z.number().int().nonnegative(),
    body: z.string().optional(),
    ...targeting,
  }),
  ban: z.strictObject({
    bannedActorId: z.uuid(),
    actorId: z.uuid(),
    timeMs: z.number().int(),
    reason: z.string().min(1).optional(),
    spaceId: z.uuid().optional(),
    ...targeting,
  }),
  reportAnswer: z.strictObject({
    reportedActorId: z.uuid().optional(),
    action: z.enum(["answer", "ban"]),
    actorId: z.uuid(),
    afterMs: z.number().int().nonnegative(),
    message: z.string().min(1).optional(),
    ...targeting,
  }),
  autoRule: z.strictObject({
    ref: z.string().min(1),
    on: z.enum(["post", "comment", "both"]),
    match: z.string().min(1).max(MAX_RULE_MATCH_LENGTH),
    action: z.enum(["confirm", "remove", "warn", "hold"]),
    actorId: z.uuid(),
    afterMs: z.number().int().nonnegative(),
    message: z.string().min(1).optional(),
    holdOutcome: z.enum(["approve", "remove"]).optional(),
    ...targeting,
  }),
  appealAnswer: z.strictObject({
    action: z.enum(["uphold", "restore"]),
    actorId: z.uuid(),
    afterMs: z.number().int().nonnegative(),
    message: z.string().min(1).optional(),
    ...targeting,
  }),
  /** A scripted line in a stream's chat, on a live stream site (ADR 113). */
  chat: z.strictObject({
    ref: z.string().min(1),
    /** The stream it's in: a post that's a stream. */
    streamId: z.uuid(),
    actorId: z.uuid(),
    /** How far into the stream it's said, in seconds. */
    seconds: z.number().nonnegative(),
    text: z.string().min(1).max(500),
    /** When a moderator removes it, in seconds into the stream (ADR 114). */
    removedAt: z.number().nonnegative().optional(),
    ...targeting,
  }),
  story: z.strictObject({
    ref: z.string().min(1),
    actorId: z.uuid(),
    /** Missing until a researcher adds one, and a version can't be saved without it. */
    picture: z.string().optional(),
    caption: z.string().max(500).optional(),
    timeMs: z.number().int(),
    lastsHours: z.number().positive().optional(),
    highlight: z.string().min(1).max(40).optional(),
    closeFriends: z.boolean().optional(),
    ...targeting,
  }),
  /**
   * One sample item on a preview page (`previewItems` in a study definition): something for sale,
   * a stream, an event. Its seller or creator is by item ID, like everything else.
   */
  previewItem: z.strictObject({
    /** The preview page's key, such as marketplace. */
    page: z.string().min(1),
    ref: z.string().min(1).max(200),
    title: z.string().min(1).max(80),
    subtitle: z.string().max(40).optional(),
    badge: z.string().max(40).optional(),
    /** A stored image. Without one, `emoji` is shown on a tile. */
    picture: z.string().optional(),
    emoji: z.string().min(1).max(32).optional(),
    detail: z.string().max(600).optional(),
    actorId: z.uuid().optional(),
    conditions: z.array(z.string()).default([]),
  }),
  contextNote: z.strictObject({
    ref: z.string().min(1),
    targetId: z.uuid(),
    body: z.string().min(1).max(2000),
    timeMs: z.number().int(),
    helpful: z.number().int().nonnegative().optional(),
    notHelpful: z.number().int().nonnegative().optional(),
    ...targeting,
  }),
  flagAnswer: z.strictObject({
    on: z.enum(["post", "comment"]).optional(),
    targetId: z.uuid().optional(),
    action: z.enum(["remove", "answer"]),
    actorId: z.uuid(),
    afterMs: z.number().int().nonnegative(),
    message: z.string().min(1).optional(),
    ...targeting,
  }),
  label: z.strictObject({
    on: z.enum(["post", "comment"]),
    targetId: z.uuid(),
    actorId: z.uuid(),
    timeMs: z.number().int(),
    label: z.string().min(1).max(MAX_LABEL_LENGTH),
    hides: z.boolean().default(false),
    reason: z.string().min(1).optional(),
    showsWho: z.boolean().default(true),
    ask: z.string().min(1).max(200).optional(),
    ...targeting,
  }),
  /** One of the study's own watched items, from watched.csv (ADR 120). */
  watched: z.strictObject({
    ref: z.string().min(1).max(100),
    actorId: z.uuid(),
    body: z.string().min(1).max(5000),
    title: z.string().min(1).optional(),
    /** A post to make it a comment on. */
    targetId: z.uuid().optional(),
  }),
  removal: z.strictObject({
    on: z.enum(["post", "comment"]),
    targetId: z.uuid(),
    actorId: z.uuid(),
    timeMs: z.number().int(),
    reason: z.string().min(1).optional(),
    ...targeting,
  }),
} as const;

export type ItemKind = keyof typeof itemDataSchemas;
export type ActorData = z.infer<typeof itemDataSchemas.actor>;
export type SpaceData = z.infer<typeof itemDataSchemas.space>;
export type PostData = z.infer<typeof itemDataSchemas.post>;
export type CommentData = z.infer<typeof itemDataSchemas.comment>;
export type ReactionData = z.infer<typeof itemDataSchemas.reaction>;
export type RemovalData = z.infer<typeof itemDataSchemas.removal>;
export type WatchedData = z.infer<typeof itemDataSchemas.watched>;
export type LabelData = z.infer<typeof itemDataSchemas.label>;
export type FlagAnswerData = z.infer<typeof itemDataSchemas.flagAnswer>;
export type BanData = z.infer<typeof itemDataSchemas.ban>;
export type ContextNoteData = z.infer<typeof itemDataSchemas.contextNote>;
export type StoryData = z.infer<typeof itemDataSchemas.story>;
export type PreviewItemData = z.infer<typeof itemDataSchemas.previewItem>;
export type ChatData = z.infer<typeof itemDataSchemas.chat>;
export type AutoRuleData = z.infer<typeof itemDataSchemas.autoRule>;
export type AppealAnswerData = z.infer<typeof itemDataSchemas.appealAnswer>;
export type ReportAnswerData = z.infer<typeof itemDataSchemas.reportAnswer>;

/**
 * Where an item came from, recorded from the start because it can't be worked out later. It belongs
 * in a methods section, and it's what will tell generated content apart from what people wrote.
 */
export interface Provenance {
  origin: "file" | "researcher" | "pack" | "generated";
  /** Whether a person has changed it since. */
  edited?: boolean;
  /** For generated content: the model and prompt. */
  detail?: Record<string, unknown>;
  /** For content from a pack: which one. */
  pack?: { id: string; name: string };
  /** For content from a pack: where it came from before that, so generated content stays marked. */
  before?: Provenance;
}

export interface DraftItem {
  id: string;
  kind: ItemKind;
  data: unknown;
  provenance: unknown;
  position: number;
}
