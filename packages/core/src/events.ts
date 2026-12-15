import { z } from "zod";
import { COMMENT_SORTS, FEED_SORTS } from "./orders.ts";
import { MAX_SEARCH_LENGTH } from "./search.ts";

/**
 * As long as the words on a preview page's button can be in `site_page.action_pressed`. The app
 * cuts longer ones, such as a label with a long site name filled in, so a press is still recorded.
 */
export const MAX_PRESSED_LABEL = 80;

const empty = z.strictObject({});

/**
 * Every kind of event, and the details each one carries. A new event type starts here. See
 * docs/adr/0006-append-only-event-log.md for what does and doesn't get written as an event.
 */
export const eventPayloadSchemas = {
  "session.started": z.strictObject({
    device: z.enum(["phone", "tablet", "desktop", "unknown"]),
    browser: z.string(),
    /** Only present when a study turns on privacy.storeIpAddress. */
    ipAddress: z.string().optional(),
  }),
  "session.heartbeat": z.strictObject({ activeMs: z.number().nonnegative(), page: z.string() }),
  "page.viewed": z.strictObject({ page: z.string() }),
  /**
   * They pressed something that's only for show (the `decor` feature), such as Marketplace. `key`
   * names it, `label` is what it said, and `page` is where they were.
   */
  "decor.pressed": z.strictObject({
    key: z.string().max(80),
    label: z.string().max(80),
    page: z.string().max(200),
  }),
  /**
   * They opened a site page, a written one such as About (ADR 129), a settings one such as
   * Notifications (ADR 130), or a preview one such as Marketplace. `from` is the key of the control they pressed, `settings` for the
   * settings page, or `link` for a link on another page.
   */
  "site_page.opened": z.strictObject({
    page: z.string().max(80),
    kind: z.enum(["written", "settings", "preview"]),
    from: z.string().max(80),
  }),
  /** They left a site page, after `ms` on it, having scrolled `scrolled` of the way down. */
  "site_page.left": z.strictObject({
    page: z.string().max(80),
    kind: z.enum(["written", "settings", "preview"]),
    ms: z.number().nonnegative(),
    scrolled: z.number().min(0).max(1),
  }),
  /**
   * They changed a setting on a settings page (ADR 130), from what they had to what they chose: a
   * switch's `true` or `false`, or a choice's words. The API writes it, only when the value changed.
   */
  "site_page.setting_changed": z.strictObject({
    page: z.string().max(80),
    setting: z.string().max(80),
    from: z.union([z.boolean(), z.string()]),
    to: z.union([z.boolean(), z.string()]),
  }),
  /**
   * They opened an item on a preview page, such as something for sale on Marketplace. `item` is
   * its ref, and `position` its place in the page's list, from 0.
   */
  "site_page.item_opened": z.strictObject({
    page: z.string().max(80),
    item: z.string().max(200),
    position: z.number().int().nonnegative(),
  }),
  /**
   * They pressed a button on a preview page's item, which says it isn't open yet. `action` is
   * which button, 0 or 1, and `label` the words it showed.
   */
  "site_page.action_pressed": z.strictObject({
    page: z.string().max(80),
    item: z.string().max(200),
    action: z.number().int().min(0).max(1),
    label: z.string().max(MAX_PRESSED_LABEL),
  }),
  /**
   * They searched (the `search` feature). `tab` is the tab they were on, and the counts are how
   * many of each the search found.
   */
  "search.submitted": z.strictObject({
    query: z.string().max(MAX_SEARCH_LENGTH),
    tab: z.enum(["top", "posts", "people", "spaces"]),
    posts: z.number().int().nonnegative(),
    people: z.number().int().nonnegative(),
    spaces: z.number().int().nonnegative(),
  }),
  /**
   * They opened something from search results. `key` is a post id, a username or a space key, and
   * `rank` is its place in the list, counting from 1.
   */
  "search.result_opened": z.strictObject({
    query: z.string().max(MAX_SEARCH_LENGTH),
    kind: z.enum(["post", "person", "space"]),
    key: z.string().max(200),
    rank: z.number().int().positive(),
  }),
  "flow.step_completed": z.strictObject({ step: z.string() }),
  "flow.exited": z.strictObject({ outcome: z.string() }),
  /** `crosspostOf` is the post a crosspost came from. */
  "content.created": z.strictObject({
    kind: z.enum(["post", "comment", "story", "message", "chat"]),
    /** For a line in a stream's chat, how far into the stream it was sent, in seconds (ADR 113). */
    secondsIn: z.number().nonnegative().optional(),
    /** For a message, who it's to, by username. */
    to: z.string().optional(),
    crosspostOf: z.string().optional(),
    /** The post this quotes. */
    quoteOf: z.string().optional(),
    /** For a story, who it's for: everyone, or only their close friends. */
    audience: z.enum(["everyone", "closeFriends"]).optional(),
    /** People in the cast they tagged in a post, by username. */
    tagged: z.array(z.string()).optional(),
  }),
  /**
   * They saw one story, for this long. `ended` is how it ended: they went on, went back, closed the
   * viewer, or its time ran out and the next began.
   */
  "story.viewed": z.strictObject({
    dwellMs: z.number().nonnegative(),
    ended: z.enum(["next", "previous", "closed", "timer"]),
    /** Where they opened it: the row of stories, or a highlight on someone's profile. */
    from: z.enum(["row", "highlight"]).optional(),
  }),
  /** They passed a post along, or took that back. It names the first post, not a repost of it. */
  "content.reposted": empty,
  "content.unreposted": empty,
  "content.liked": empty,
  "content.unliked": empty,
  /** A vote replaces the one before it. Null means they took their vote back. */
  "content.voted": z.strictObject({ value: z.enum(["up", "down"]).nullable() }),
  "content.flagged": empty,
  "content.unflagged": empty,
  /** Someone opened a post's own page. `from` is the list they came from, or "direct" if none. */
  "content.opened": z.strictObject({ from: z.string() }),
  /** They opened the website a post links to. */
  "content.link_opened": empty,
  /** They uncovered a post tagged this way. */
  "content.revealed": z.strictObject({ tags: z.array(z.enum(["spoiler", "adult"])) }),
  "content.saved": empty,
  "content.unsaved": empty,
  /** They stopped notifications about a thread, or started them again. The target is its post. */
  "content.thread_muted": empty,
  /** They pressed Show on something a label covered. The label is what it said, like "Spam". */
  "content.label_shown": z.strictObject({ label: z.string() }),
  /** They pressed Show on a comment folded for its score (ADR 119). */
  "content.unfolded": empty,
  /** They answered the question on a moderator's label, such as "Do you agree with this flag?" */
  "content.label_answered": z.strictObject({ label: z.string(), agree: z.boolean() }),
  /** They opened the community rules, from a label's offer or the menu. */
  "rules.opened": z.strictObject({ from: z.enum(["label", "menu"]) }),
  "content.thread_unmuted": empty,
  "content.hidden": empty,
  "content.unhidden": empty,
  /** They chose an option in a poll, by its place in the list, from 0. They can't change it. */
  "content.poll_voted": z.strictObject({ option: z.number().int().nonnegative() }),
  /** They copied a link to a post. */
  "content.shared": z.strictObject({ method: z.enum(["copy"]) }),
  /** The raw time on screen. Any minimum or maximum gets applied at analysis, not here. */
  "content.viewed": z.strictObject({ dwellMs: z.number().nonnegative(), surface: z.string() }),
  /**
   * One spell of watching a post's video, reported when it ends or stops being on screen (ADR 94).
   * `playedMs` is time it was actually playing. `furthestSeconds` is how far into it they got.
   * `ended` is how many times it reached its end. `soundOn` is whether its sound was ever on.
   */
  /**
   * A pre-roll ad before a video (ADR 97), reported when it ends, is skipped, or the page closes.
   * The target is the video it came before. `skippedAt` is how many seconds in they skipped, or
   * null. `visited` is whether they pressed Visit site.
   */
  "preroll.watched": z.strictObject({
    ad: z.string(),
    playedMs: z.number().nonnegative(),
    seconds: z.number().nonnegative(),
    skippedAt: z.number().nonnegative().nullable(),
    completed: z.boolean(),
    visited: z.boolean(),
    soundOn: z.boolean(),
    /** Whether captions were showing when it was reported, for an ad that has them. */
    captionsOn: z.boolean().optional(),
  }),
  /**
   * They opened "Why am I seeing this ad?" from an ad's label. For a post, `ad` is its ref (the
   * event's target is its content id); for a pre-roll, the ad's `id`.
   */
  "ad.why_opened": z.strictObject({
    ad: z.string().max(200),
    kind: z.enum(["post", "preroll"]),
  }),
  "video.watched": z.strictObject({
    playedMs: z.number().nonnegative(),
    seconds: z.number().nonnegative(),
    furthestSeconds: z.number().nonnegative(),
    ended: z.number().int().nonnegative(),
    plays: z.number().int().nonnegative(),
    pauses: z.number().int().nonnegative(),
    seeks: z.number().int().nonnegative(),
    soundOn: z.boolean(),
    /** Whether captions were showing when it was reported, for a video that has them (ADR 101). */
    captionsOn: z.boolean().optional(),
    surface: z.string(),
  }),
  "actor.followed": empty,
  "actor.unfollowed": empty,
  "actor.muted": empty,
  "actor.unmuted": empty,
  /** They put someone on their close friends list, for stories, or took them off. */
  "actor.close_friend_added": empty,
  "actor.close_friend_removed": empty,
  /** They rated a context note on a post. Null takes their rating back. `note` is its ID in the study. */
  "content.note_rated": z.strictObject({
    note: z.string(),
    value: z.enum(["helpful", "not_helpful"]).nullable(),
  }),
  "actor.blocked": empty,
  "actor.unblocked": empty,
  "actor.reported": z.strictObject({ reason: z.string() }),
  "profile.updated": z.strictObject({ fields: z.array(z.string()) }),
  "notifications.viewed": empty,
  /** They narrowed their notifications to one kind, or went back to all of them (ADR 107). */
  "notifications.filtered": z.strictObject({
    filter: z.enum(["all", "replies", "reactions", "follows", "moderation"]),
  }),
  /** They opened their conversation with someone in the cast. `targetActorId` is who. */
  "messages.opened": empty,
  /** The app came to the front, on their phone. See ADR 66. */
  "app.opened": z.strictObject({ platform: z.enum(["ios", "android"]) }),
  /** The app went to the background, after this long in front. */
  "app.closed": z.strictObject({ secondsOpen: z.number().nonnegative() }),
  /**
   * Whether they allowed push notifications, when the app asked. `reason` is there when the phone
   * couldn't set them up, in its own words: a build without its Firebase file, say.
   */
  "push.permission": z.strictObject({
    granted: z.boolean(),
    reason: z.string().max(200).optional(),
  }),
  /** A push notification was sent to their phone: for a notification, or a direct message. */
  "push.sent": z.strictObject({ kind: z.enum(["notification", "message"]), about: z.string() }),
  /** They opened the app from a push notification. */
  "push.opened": z.strictObject({ kind: z.enum(["notification", "message"]) }),
  /**
   * They answered what a beat asked them in the feed (ADR 89). `beat` is the beat's ID. `answers`
   * has each question's ID with what they chose or wrote. `tookMs` is from when it was on their
   * screen to when they answered, by their device's clock.
   */
  "question.answered": z.strictObject({
    beat: z.string(),
    answers: z.record(z.string(), z.union([z.string(), z.number(), z.array(z.string())])),
    tookMs: z.number().int().nonnegative().optional(),
  }),
  /** They put a beat's question aside without answering. */
  "question.dismissed": z.strictObject({
    beat: z.string(),
    tookMs: z.number().int().nonnegative().optional(),
  }),
  /** They pressed the button on a moderator's warning. `targetContentId` is what it was about. */
  "moderation.warning_acknowledged": empty,
  /**
   * An automatic rule caught what they wrote. `rule` is its ID in the study. `unpostedText` is only
   * here if a study records what someone hasn't posted (ADR 36). Without a target, it isn't posted yet.
   */
  "moderation.rule_fired": z.strictObject({
    rule: z.string(),
    action: z.enum(["confirm", "remove", "warn", "hold"]),
    unpostedText: z.string().optional(),
  }),
  /** What they did when a rule asked if they were sure. */
  "moderation.confirm_answered": z.strictObject({
    rule: z.string(),
    choice: z.enum(["posted", "went_back"]),
  }),
  /**
   * A researcher took down what they wrote in a shared world, from the Monitor page, as the study's
   * moderator (ADR 68). It's a removal like any other, so others see it as one.
   */
  "moderation.removed_live": z.strictObject({ reason: z.string().optional() }),
  /**
   * They appealed a moderator's removal or label of what they wrote. Appeals from before labels
   * don't say, and were all of removals.
   */
  "moderation.appealed": z.strictObject({
    text: z.string(),
    of: z.enum(["removal", "label"]).optional(),
  }),
  /** Someone took a place in a world made on request, through this join link (ADR 110). */
  "world.joined": z.strictObject({ link: z.string() }),
  /**
   * Someone withdrew from a world made on request. Their own events are deleted, so this is what
   * tells a reader of the world's record to drop its copy of theirs. `pseudonym` is the ID their
   * events carried there. ADR 111.
   */
  "member.withdrawn": z.strictObject({ pseudonym: z.string() }),
  /** The Long Commons opened a vote in a made world (ADR 122). By the platform. */
  "vote.opened": z.strictObject({ voteId: z.string() }),
  /** A vote was closed by a call, before its time. By the platform. */
  "vote.closed": z.strictObject({ voteId: z.string() }),
  /** A member chose in one item of a vote. Choosing again replaces it. */
  "vote.cast": z.strictObject({ voteId: z.string(), itemId: z.string(), choiceId: z.string() }),
  /** A member raised a motion, such as a recall. It does nothing else in Truman. */
  "motion.raised": z.strictObject({ motionId: z.string() }),
  /**
   * They opened a live channel on a live stream site (ADR 112). `secondsIn` is how far into the
   * stream it was, and `visit` which of their visits. How long they stayed is in the stream's
   * spells, which the server keeps, since a browser can't be relied on to say when it left.
   */
  /**
   * They sent a heart on a stream (ADR 113). It can be sent again and again, so it isn't a like,
   * which is once for each person. `secondsIn` is how far into the stream it was.
   */
  "stream.hearted": z.strictObject({ secondsIn: z.number().nonnegative() }),
  /**
   * A line they tried to send in chat that the server refused, because a moderator had timed them
   * out or slow mode's gap hadn't passed (ADR 114). The words aren't kept.
   */
  "stream.chat_refused": z.strictObject({
    secondsIn: z.number().nonnegative(),
    why: z.enum(["timeout", "slow"]),
    secondsLeft: z.number().nonnegative(),
  }),
  "stream.joined": z.strictObject({
    secondsIn: z.number().nonnegative(),
    visit: z.number().int().positive(),
  }),
  /** Which space, by its key in the study. */
  "space.joined": z.strictObject({ space: z.string() }),
  "space.left": z.strictObject({ space: z.string() }),
  /** They chose the flair they show in a space. Null means they took it off. */
  "space.flair_chosen": z.strictObject({ space: z.string(), flair: z.string().nullable() }),
  /** Someone chose an order for a feed, where a study allows that. Null is the study's own order. */
  "feed.sort_changed": z.strictObject({
    surface: z.enum(["home", "space", "following"]),
    sort: z.enum(FEED_SORTS).nullable(),
  }),
  /** Someone chose an order for comments, where a study allows that. Null is the study's own. */
  "comments.sort_changed": z.strictObject({ sort: z.enum(COMMENT_SORTS).nullable() }),
  /** A scripted reaction was triggered by something a participant did. */
  "reaction.scheduled": z.strictObject({
    reaction: z.enum([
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
    ]),
    /**
     * On a removal, the reason the study wrote, if any. On a warning or answer, what it says. On a
     * label, the label.
     */
    reason: z.string().optional(),
    dueAt: z.iso.datetime(),
  }),
} as const;

export type EventType = keyof typeof eventPayloadSchemas;

export type EventPayload<T extends EventType> = z.infer<(typeof eventPayloadSchemas)[T]>;

/** `outside` is a seat: an account something outside Truman acts as (ADR 111). */
export const EVENT_SOURCES = [
  "participant",
  "script",
  "llm",
  "researcher",
  "system",
  "outside",
] as const;

export type EventSource = (typeof EVENT_SOURCES)[number];
