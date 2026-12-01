import {
  type CommonClass,
  civicOn,
  type FeatureSet,
  featuresFor,
  questionAnswerSchema,
  type StudySettings,
} from "@truman3/core";
import { z } from "zod";

/**
 * What a seat can do and see: each action's name, its common class, the input it takes, and the
 * request a participant's browser would send for it. Acting as a seat sends that same request to
 * the same routes, inside the server, so nothing here decides what's allowed. ADR 111.
 *
 * Words only, for now: no images, video, polls, or stories.
 */

/** What every action a browser reports carries. */
export interface ActionMeta {
  clientEventId: string;
  occurredAt: string;
}

/** A request to one of the routes participants use. */
export interface SiteRequest {
  method: "GET" | "POST";
  path: string;
  json?: Record<string, unknown>;
  form?: Record<string, string>;
}

export interface CatalogEntry {
  name: string;
  kind: "act" | "look";
  class: CommonClass;
  description: string;
  input: z.ZodObject;
  /** Whether this study, in this condition, has it. */
  on: (features: FeatureSet) => boolean;
  /** Only where the study turns on the civic door (ADR 122). */
  civic?: true;
  /** Only for a stand-in, who plays one of the world's people. Residents never vote. */
  standIns?: true;
  // biome-ignore lint/suspicious/noExplicitAny: each entry's input is checked against its own schema before this is called.
  request: (input: any, meta: ActionMeta) => SiteRequest;
}

const content = z.uuid().describe("The ID of a post or comment, from a look.");
const username = z
  .string()
  .regex(/^[A-Za-z0-9_.-]{1,30}$/)
  // It goes into an address, where a name of only dots would mean somewhere else.
  .refine((name) => !/^\.+$/.test(name))
  .describe("Someone's username, without the @.");
const always = () => true;

const toggle = (path: string, active: boolean) => (input: { on: string }, meta: ActionMeta) => ({
  method: "POST" as const,
  path: `/content/${input.on}/${path}`,
  json: { ...meta, active },
});
const vote = (value: "up" | "down" | null) => (input: { on: string }, meta: ActionMeta) => ({
  method: "POST" as const,
  path: `/content/${input.on}/vote`,
  json: { ...meta, value },
});
const relation = (action: "follow" | "unfollow") => (input: { who: string }, meta: ActionMeta) => ({
  method: "POST" as const,
  path: `/actors/${input.who}/relation`,
  json: { ...meta, action },
});
const on = z.strictObject({ on: content });
const who = z.strictObject({ who: username });

const ENTRIES: CatalogEntry[] = [
  {
    name: "post",
    kind: "act",
    class: "write",
    description: "Write a post of your own.",
    input: z.strictObject({
      text: z.string().min(1).max(5000),
      title: z.string().optional().describe("Only on a site whose posts have titles."),
      space: z.string().optional().describe("The key of the community it goes in, if any."),
    }),
    on: (features) => features.posting,
    request: (input: { text: string; title?: string; space?: string }, meta) => ({
      method: "POST",
      path: "/posts",
      form: {
        ...meta,
        body: input.text,
        ...(input.title ? { title: input.title } : {}),
        ...(input.space ? { space: input.space } : {}),
      },
    }),
  },
  {
    name: "comment",
    kind: "act",
    class: "reply",
    description: "Comment on a post, or reply to a comment.",
    input: z.strictObject({ on: content, text: z.string().min(1).max(5000) }),
    on: (features) => features.comments,
    request: (input: { on: string; text: string }, meta) => ({
      method: "POST",
      path: `/content/${input.on}/comments`,
      json: { ...meta, body: input.text },
    }),
  },
  {
    name: "like",
    kind: "act",
    class: "react",
    description: "Like a post or comment.",
    input: on,
    on: (features) => features.likes,
    request: toggle("like", true),
  },
  {
    name: "unlike",
    kind: "act",
    class: "react",
    description: "Take back a like.",
    input: on,
    on: (features) => features.likes,
    request: toggle("like", false),
  },
  {
    name: "upvote",
    kind: "act",
    class: "react",
    description: "Vote a post or comment up.",
    input: on,
    on: (features) => features.votes,
    request: vote("up"),
  },
  {
    name: "downvote",
    kind: "act",
    class: "react",
    description: "Vote a post or comment down.",
    input: on,
    on: (features) => features.votes,
    request: vote("down"),
  },
  {
    name: "unvote",
    kind: "act",
    class: "react",
    description: "Take back a vote.",
    input: on,
    on: (features) => features.votes,
    request: vote(null),
  },
  {
    name: "repost",
    kind: "act",
    class: "react",
    description: "Pass a post along to your followers.",
    input: on,
    on: (features) => features.reposts,
    request: toggle("repost", true),
  },
  {
    name: "flag",
    kind: "act",
    class: "report",
    description: "Report a post or comment to the moderators.",
    input: on,
    on: (features) => features.flagging,
    request: toggle("flag", true),
  },
  {
    name: "follow",
    kind: "act",
    class: "react",
    description: "Follow someone.",
    input: who,
    on: (features) => features.following,
    request: relation("follow"),
  },
  {
    name: "unfollow",
    kind: "act",
    class: "react",
    description: "Stop following someone.",
    input: who,
    on: (features) => features.following,
    request: relation("unfollow"),
  },
  {
    name: "message",
    kind: "act",
    class: "message",
    description: "Send someone a direct message.",
    input: z.strictObject({ to: username, text: z.string().min(1).max(5000) }),
    on: (features) => features.messages,
    request: (input: { to: string; text: string }, meta) => ({
      method: "POST",
      path: `/messages/${input.to}`,
      json: { ...meta, body: input.text },
    }),
  },
  {
    name: "answer_question",
    kind: "act",
    class: "answer",
    description:
      "Answer what the study asked you, by the question's ID from read_questions, with an answer for each of its questions by their IDs.",
    input: z.strictObject({
      question: z.uuid().describe("The ID of what was asked, from read_questions."),
      answers: z.record(z.string(), questionAnswerSchema),
    }),
    on: (features) => features.questions,
    request: (input: { question: string; answers: Record<string, unknown> }, meta: ActionMeta) => ({
      method: "POST",
      path: `/questions/${input.question}/answer`,
      json: { ...meta, answers: input.answers },
    }),
  },
  {
    name: "read_feed",
    kind: "look",
    class: "look",
    description: "The posts a member sees now, with their comments.",
    input: z.strictObject({}),
    on: always,
    request: () => ({ method: "GET", path: "/feed" }),
  },
  {
    name: "read_post",
    kind: "look",
    class: "look",
    description:
      "A post's own page, with its comments in the study's order. Where comments wait for a post's page, this is the only place to read them.",
    input: z.strictObject({ post: content }),
    on: (features) => features.postPages,
    request: (input: { post: string }) => ({
      method: "GET",
      path: `/feed?surface=post&post=${input.post}`,
    }),
  },
  {
    name: "cast_vote",
    kind: "act",
    class: "vote",
    description:
      "Choose in one item of an open vote, by the vote's, the item's and the choice's IDs from read_votes. Choosing again replaces it.",
    input: z.strictObject({
      vote: z.string().describe("The vote's ID, from read_votes."),
      item: z.string(),
      choice: z.string(),
    }),
    on: always,
    civic: true,
    standIns: true,
    request: (input: { vote: string; item: string; choice: string }, meta: ActionMeta) => ({
      method: "POST",
      path: `/votes/${input.vote}/choose`,
      json: { ...meta, itemId: input.item, choiceId: input.choice },
    }),
  },
  {
    name: "raise_motion",
    kind: "act",
    class: "vote",
    description:
      "Raise a motion the community offers, such as a recall, by its ID from read_votes.",
    input: z.strictObject({ motion: z.string() }),
    on: always,
    civic: true,
    standIns: true,
    request: (input: { motion: string }, meta: ActionMeta) => ({
      method: "POST",
      path: `/motions/${input.motion}/raise`,
      json: { ...meta },
    }),
  },
  {
    name: "read_votes",
    kind: "look",
    class: "look",
    description:
      "The community's open votes and their items, the motions you may raise, and its residents. Counts show once a vote closes.",
    input: z.strictObject({}),
    on: always,
    civic: true,
    request: () => ({ method: "GET", path: "/community" }),
  },
  {
    name: "read_profile",
    kind: "look",
    class: "look",
    description: "A member's profile, with a resident's mandate where you may read it.",
    input: z.strictObject({ username }),
    on: always,
    civic: true,
    request: (input: { username: string }) => ({
      method: "GET",
      path: `/actors/${input.username}`,
    }),
  },
  {
    name: "read_questions",
    kind: "look",
    class: "look",
    description:
      "What the study has asked you and you haven't answered yet, oldest first. In a simulated world, a stand-in is asked what a participant would be (ADR 121).",
    input: z.strictObject({}),
    on: (features) => features.questions,
    request: () => ({ method: "GET", path: "/questions" }),
  },
  {
    name: "read_notifications",
    kind: "look",
    class: "look",
    description: "What others have done that's about you: replies, likes, follows.",
    input: z.strictObject({}),
    on: always,
    request: () => ({ method: "GET", path: "/notifications" }),
  },
  {
    name: "read_messages",
    kind: "look",
    class: "look",
    description: "Your conversations, or the messages in one of them.",
    input: z.strictObject({
      with: username.optional().describe("Leave out for the list of conversations."),
    }),
    on: (features) => features.messages,
    request: (input: { with?: string }) => ({
      method: "GET",
      path: input.with ? `/messages/${input.with}` : "/messages",
    }),
  },
];

/** What a seat in this study, in this condition, can do and see. */
export function catalogFor(
  settings: StudySettings,
  conditionKey: string,
  seatKind?: string,
): CatalogEntry[] {
  const features = featuresFor(settings, conditionKey);
  const civic = civicOn(settings);
  return ENTRIES.filter(
    (entry) =>
      entry.on(features) && (!entry.civic || civic) && (!entry.standIns || seatKind === "stand-in"),
  );
}
