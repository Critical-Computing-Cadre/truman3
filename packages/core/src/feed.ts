import { z } from "zod";
import { COMMENT_SORTS, FEED_SORTS } from "./orders.ts";
import { POST_TAGS } from "./post-extras.ts";
import { type AskedQuestion, askedQuestionSchema, scaleEnds } from "./study/beats.ts";

/** A flair label, as drawn. */
const feedFlairSchema = z.object({ text: z.string(), color: z.string().optional() });

export const feedAuthorSchema = z.object({
  username: z.string(),
  name: z.string(),
  pictureUrl: z.string().nullable(),
  /** The viewer's own account, which links to their own page rather than a profile. */
  isViewer: z.boolean(),
  /** Marked as a moderator in the study. Only ever true, so it's absent for everyone else. */
  moderator: z.literal(true).optional(),
  /** A label the study gives them, on a platform with badges. */
  badge: z.string().optional(),
  /** A moderator has banned them, everywhere or from this post's community. Only ever true. */
  banned: z.literal(true).optional(),
  /** Their points, on a platform with karma. */
  karma: z.number().optional(),
  /** Their flair in the community this post is in. */
  flair: feedFlairSchema.optional(),
});

/**
 * A moderator took this down. Someone else's then has no text, pictures, or anything else of what it
 * said, so it can't be read from a response. The author still gets what they wrote.
 */
export const feedRemovedSchema = z.object({
  /** The moderator's name. */
  by: z.string(),
  reason: z.string().optional(),
  /** On a platform with appeals, whether its author can still appeal, or already has. */
  appeal: z.enum(["open", "sent"]).optional(),
});
export type FeedRemoved = z.infer<typeof feedRemovedSchema>;

/**
 * A moderator's label on a post or comment, such as "Spam". One that hides covers what it's on
 * until someone presses Show. A participant's own post is never covered for them.
 */
export const feedLabelSchema = z.object({
  text: z.string(),
  /** The moderator's name. Empty when the study doesn't say who gave it. */
  by: z.string(),
  /** A yes-or-no question it asks, until this person answers it. */
  ask: z.string().optional(),
  hides: z.boolean(),
  reason: z.string().optional(),
  /** On a platform with appeals, whether its author can still appeal, or already has. */
  appeal: z.enum(["open", "sent"]).optional(),
});
export type FeedLabel = z.infer<typeof feedLabelSchema>;

/** A moderator's warning to this participant, waiting for them to acknowledge it. */
export const feedWarningSchema = z.object({
  id: z.string(),
  /** The moderator's name. */
  by: z.string(),
  message: z.string(),
  /** Whether it's about their post or their comment. */
  kind: z.enum(["post", "comment"]),
  at: z.iso.datetime(),
});
export type FeedWarning = z.infer<typeof feedWarningSchema>;

/** What a beat is asking this participant, waiting for them to answer or put aside (ADR 89). */
export const feedQuestionSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  questions: z.array(askedQuestionSchema),
  /** Whether it stays until they answer. */
  required: z.boolean(),
});
export type FeedQuestion = z.infer<typeof feedQuestionSchema>;

/** One answer: a number on a scale, one choice, several, or their own words. */
export const questionAnswerSchema = z.union([
  z.number().int(),
  z.string().max(500),
  z.array(z.string()).max(8),
]);
export type QuestionAnswer = z.infer<typeof questionAnswerSchema>;

/**
 * What's wrong with a set of answers, or null. Every question has to be answered, with something
 * it offered. Used where they're typed and again where they're saved.
 */
export function problemWithAnswers(
  questions: readonly AskedQuestion[],
  answers: Record<string, QuestionAnswer>,
): string | null {
  const known = new Set(questions.map(({ id }) => id));
  if (Object.keys(answers).some((id) => !known.has(id))) {
    return "That isn't one of the questions.";
  }
  for (const question of questions) {
    const answer = answers[question.id];
    if (answer === undefined) {
      return "Please answer each question.";
    }
    if (question.type === "scale") {
      const { min, max } = scaleEnds(question);
      if (typeof answer !== "number" || answer < min || answer > max) {
        return "Please answer each question.";
      }
    } else if (question.type === "choice") {
      if (typeof answer !== "string" || !question.choices?.includes(answer)) {
        return "Please answer each question.";
      }
    } else if (question.type === "choices") {
      if (
        !Array.isArray(answer) ||
        answer.length === 0 ||
        new Set(answer).size !== answer.length ||
        answer.some((choice) => !question.choices?.includes(choice))
      ) {
        return "Please answer each question.";
      }
    } else if (typeof answer !== "string" || answer.trim() === "") {
      return "Please answer each question.";
    }
  }
  return null;
}

/** One line of a mod log. It never has what the removed post or comment said. */
export const modLogEntrySchema = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  /** The moderator's name. */
  by: z.string(),
  /** A post or comment was removed, or a person was banned. */
  kind: z.enum(["post", "comment", "person"]),
  /** Whose it was, or who was banned. Null if it's the viewer's own. */
  authorName: z.string().nullable(),
  /** Who was banned, for a link to their page. */
  username: z.string().optional(),
  space: z.object({ key: z.string(), name: z.string() }).optional(),
  reason: z.string().optional(),
  /** The post it's on, for a link to its page. A ban has none. */
  postId: z.string().optional(),
  commentId: z.string().optional(),
});
export type ModLogEntry = z.infer<typeof modLogEntrySchema>;

/** How deep a thread can go. It keeps deep threads readable on a phone, and the work bounded. */
export const MAX_REPLY_DEPTH = 16;

export const feedCommentSchema = z.object({
  id: z.string(),
  /** How many replies down this is. 0 is directly on the post. Always 0 without threads. */
  depth: z.number().int().nonnegative(),
  author: feedAuthorSchema,
  body: z.string(),
  at: z.iso.datetime(),
  likes: z.number(),
  liked: z.boolean(),
  ups: z.number(),
  downs: z.number(),
  /** How this viewer voted. */
  vote: z.enum(["up", "down"]).nullable(),
  flagged: z.boolean(),
  removed: feedRemovedSchema.optional(),
  /** What moderators have labeled it, on a platform with labels. */
  labels: z.array(feedLabelSchema).optional(),
  /** Waiting for a moderator's approval. Only its author sees this. Only ever true. */
  held: z.literal(true).optional(),
  /**
   * Its score is below the study's `foldBelow`, so it's folded for everyone, with a button to show
   * it. Its replies fold with it. Only ever true (ADR 119).
   */
  folded: z.literal(true).optional(),
});

/** The most photos one post can have. */
export const MAX_ATTACHMENTS = 10;

/** What's known about a video from the file itself (ADR 94). Older or hosted ones may not have it. */
export const videoDetailsSchema = z.object({
  seconds: z.number().nonnegative().optional(),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  hasSound: z.boolean().optional(),
});

/**
 * What makes a post a stream, on a live stream site (ADR 112): which of the participant's visits
 * it's on, and how far in it is when they arrive. From there it runs on the real clock.
 */
export const streamSchema = z.strictObject({
  /** Which visit it's on, from 1. */
  visit: z.number().int().min(1),
  /** How far in it is when they arrive, in minutes. Negative means it starts that long after. */
  minutesIn: z.number().min(-60).max(60).default(0),
  /** How many it says are watching as it starts, and as it ends. Leave the second out to hold steady. */
  viewersFrom: z.number().int().nonnegative().default(0),
  viewersTo: z.number().int().nonnegative().optional(),
  /** What it's filed under, such as "Just chatting". */
  category: z.string().min(1).max(60).optional(),
});
export type Stream = z.infer<typeof streamSchema>;

/** A file on a post: a photo, or a video with a picture to show before it plays (ADR 24, 94). */
export const attachmentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("image"), key: z.string() }),
  z.object({
    type: z.literal("video"),
    key: z.string(),
    /** The picture shown before it plays. Without one, the browser shows its first frame. */
    poster: z.string().optional(),
    /** Its captions, a WebVTT file (ADR 101). */
    captions: z.string().optional(),
    ...videoDetailsSchema.shape,
  }),
]);
export type Attachment = z.infer<typeof attachmentSchema>;

export const feedAttachmentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("image"), url: z.string() }),
  z.object({
    type: z.literal("video"),
    url: z.string(),
    posterUrl: z.string().optional(),
    captionsUrl: z.string().optional(),
    ...videoDetailsSchema.shape,
  }),
]);
export type FeedAttachment = z.infer<typeof feedAttachmentSchema>;

/** The picture that stands for an attachment in a thumbnail: a photo, or a video's poster. */
export const thumbnailOf = (attachment: FeedAttachment | undefined): string | undefined =>
  attachment?.type === "video" ? attachment.posterUrl : attachment?.url;
export const thumbnailKeyOf = (attachment: Attachment | undefined): string | undefined =>
  attachment?.type === "video" ? attachment.poster : attachment?.key;

/**
 * A poll, as this viewer may see it. The counts only reach a browser if they're allowed to see them
 * now, so hiding results before someone votes can't be got around by reading the response.
 */
export const feedPollSchema = z.object({
  options: z.array(z.object({ text: z.string(), votes: z.number().optional() })),
  /** The option this viewer chose, by its place in the list. */
  voted: z.number().nullable(),
});
export type FeedPoll = z.infer<typeof feedPollSchema>;

/** What a crosspost shows of the post it came from. */
export const feedOriginalSchema = z.object({
  id: z.string(),
  authorName: z.string(),
  title: z.string().optional(),
  body: z.string(),
  imageUrl: z.string().optional(),
  linkDomain: z.string().optional(),
  space: z.object({ key: z.string(), name: z.string() }).optional(),
});
export type FeedOriginal = z.infer<typeof feedOriginalSchema>;

export const feedPostSchema = z.object({
  id: z.string(),
  author: feedAuthorSchema,
  /** Its title, on a platform with titles. */
  title: z.string().optional(),
  body: z.string(),
  attachments: z.array(feedAttachmentSchema),
  /** Where it links to, on a platform with link posts. */
  link: z.object({ url: z.string(), domain: z.string() }).optional(),
  /** Its poll, on a platform with polls. */
  poll: feedPollSchema.optional(),
  /** Its label in its community, on a platform with flair. */
  flair: feedFlairSchema.optional(),
  /** On a crosspost, the post it came from. Null if this viewer can't see that post. */
  crosspost: z.object({ original: feedOriginalSchema.nullable() }).optional(),
  /** On a quote post, the post it quotes. Null if this viewer can't see that post. */
  quote: z.object({ original: feedOriginalSchema.nullable() }).optional(),
  /**
   * Someone passed this along, so it's in this list under their name. The rest of what's here is the
   * post itself, which is what likes and replies go to. `id` is the repost, which the record names.
   */
  repostedBy: z
    .object({
      id: z.string(),
      name: z.string(),
      username: z.string(),
      isViewer: z.boolean(),
      /** Who they got it from, in a chain of reposts. */
      via: z.string().optional(),
    })
    .optional(),
  /** A note on it, on a platform with context notes. */
  contextNote: z
    .object({
      body: z.string(),
      helpful: z.number(),
      notHelpful: z.number(),
      /** How this viewer rated it. */
      rating: z.enum(["helpful", "not_helpful"]).nullable(),
    })
    .optional(),
  /** Marks this as an ad, with the label the study wrote. */
  ad: z.string().optional(),
  /** An ad's own "Why am I seeing this ad?" text, with the site's name filled in. */
  adWhy: z.string().optional(),
  /** Whether this video always or never has a pre-roll ad (ADR 97). */
  preroll: z.enum(["always", "never"]).optional(),
  /** Someone in the cast who liked it, for "Liked by Ann and 41 others." */
  likedBy: z.string().optional(),
  /** Where it says it was, on a platform with places. */
  place: z.string().optional(),
  /** People in it, on a platform with tagging. */
  tagged: z
    .array(
      z.object({
        username: z.string(),
        name: z.string(),
        /** Whether it's whoever is looking: a study tagged them. */
        isViewer: z.boolean().optional(),
      }),
    )
    .optional(),
  /** How many it says have seen it, on a platform with view counts. */
  viewCount: z.number().optional(),
  /** How many have passed it along, on a platform with reposts. */
  repostCount: z.number().optional(),
  /** How many have quoted it, on a platform with quote posts. */
  quoteCount: z.number().optional(),
  /** This viewer passed it along. Only ever true. */
  reposted: z.literal(true).optional(),
  /** Kept on top of this list by the study. Only ever true. */
  pinned: z.literal(true).optional(),
  /** Nobody can comment on it. Only ever true. */
  locked: z.literal(true).optional(),
  /** Why it's covered until someone clicks it. Left out if it isn't. */
  tags: z.array(z.enum(POST_TAGS)).optional(),
  /** This viewer saved it. Only ever true. */
  saved: z.literal(true).optional(),
  /** Whether this person muted notifications about it, on a platform with that. */
  threadMuted: z.literal(true).optional(),
  /** This viewer hid it. It only reaches them on their list of hidden posts, or its own page. */
  hidden: z.literal(true).optional(),
  /** The space it belongs to, on a platform with spaces. */
  space: z
    .object({ key: z.string(), name: z.string(), pictureUrl: z.string().optional() })
    .optional(),
  at: z.iso.datetime(),
  likes: z.number(),
  liked: z.boolean(),
  ups: z.number(),
  downs: z.number(),
  /** How this viewer voted. */
  vote: z.enum(["up", "down"]).nullable(),
  flagged: z.boolean(),
  removed: feedRemovedSchema.optional(),
  /** What moderators have labeled it, on a platform with labels. */
  labels: z.array(feedLabelSchema).optional(),
  /** Waiting for a moderator's approval. Only its author sees this. Only ever true. */
  held: z.literal(true).optional(),
  comments: z.array(feedCommentSchema),
  /** How many comments it has, even in a list that leaves them for the post's own page. */
  commentCount: z.number(),
});

export const feedResponseSchema = z.object({
  posts: z.array(feedPostSchema),
  /** The order this person chose for this list, where a study lets them. Null is the study's. */
  sort: z.enum(FEED_SORTS).nullable().optional(),
  /** The order this person chose for comments, where a study lets them. Null is the study's. */
  commentSort: z.enum(COMMENT_SORTS).nullable().optional(),
});

/** Someone found by a search. */
export const searchPersonSchema = z.object({
  username: z.string(),
  name: z.string(),
  pictureUrl: z.string().nullable(),
  badge: z.string().optional(),
  bio: z.string().optional(),
});

/** A community found by a search. */
export const searchSpaceSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string().optional(),
});

/** What a search finds. A tab that wasn't asked for comes back empty. */
export const searchResponseSchema = z.object({
  posts: z.array(feedPostSchema),
  people: z.array(searchPersonSchema),
  spaces: z.array(searchSpaceSchema),
});

/** A space, as a participant sees it. */
export const spaceViewSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  rules: z.string().nullable(),
  pictureUrl: z.string().nullable(),
  bannerUrl: z.string().nullable(),
  /** A color from the study, as #rrggbb. Draw it with `textOnAccent` for what goes on top. */
  accent: z.string().nullable(),
  /** How many members it says it has. Null if the study didn't write a number, so none is shown. */
  memberCount: z.number().nullable(),
  joined: z.boolean(),
  /** What posts in it can be labeled with. Empty on a platform without flair. */
  postFlair: z.array(feedFlairSchema),
  /** What people in it can show beside their name. Empty on a platform without flair. */
  userFlair: z.array(feedFlairSchema),
  /** Whether a post someone writes here has to have flair. */
  requirePostFlair: z.boolean(),
  /** The flair this person chose here. */
  myFlair: z.string().nullable(),
});
export type SpaceView = z.infer<typeof spaceViewSchema>;

export type FeedAuthor = z.infer<typeof feedAuthorSchema>;
export type FeedComment = z.infer<typeof feedCommentSchema>;
export type FeedPost = z.infer<typeof feedPostSchema>;
export type FeedResponse = z.infer<typeof feedResponseSchema>;
export type SearchPerson = z.infer<typeof searchPersonSchema>;
export type SearchSpace = z.infer<typeof searchSpaceSchema>;
export type SearchResponse = z.infer<typeof searchResponseSchema>;

/** One story, as a viewer gets it. */
export const feedStorySchema = z.object({
  id: z.string(),
  imageUrl: z.string(),
  caption: z.string().optional(),
  at: z.iso.datetime(),
  seen: z.boolean(),
  /** Only for the poster's close friends. */
  closeFriends: z.boolean().optional(),
});

export type FeedStory = z.infer<typeof feedStorySchema>;

/** Someone's stories that are up now, in the order they were posted. */
export const storyGroupSchema = z.object({
  author: z.object({
    username: z.string(),
    name: z.string(),
    pictureUrl: z.string().nullable(),
    isViewer: z.boolean(),
  }),
  stories: z.array(feedStorySchema),
  /** Whether this viewer has seen every one. */
  allSeen: z.boolean(),
  /** Whether any is only for the poster's close friends, which gets a green ring. */
  closeFriends: z.boolean(),
});
export type StoryGroup = z.infer<typeof storyGroupSchema>;

/** Stories kept on someone's profile under one name. */
export const highlightSchema = z.object({
  title: z.string(),
  stories: z.array(feedStorySchema),
});
export type Highlight = z.infer<typeof highlightSchema>;
