import type { CommonClass } from "./commons.ts";
import type { EventType } from "./events.ts";

/**
 * Each kind of event's common class, for a world's record (ADR 111), or null where it's left out
 * of the record. What's left out isn't something a member did in the community: their session and
 * device, the study's flow, their own private settings (muting, hiding, blocking, sorting), and
 * what Truman scheduled. A new event type has to be added here, and a test fails until it is.
 */
export const EVENT_CLASSES: Record<EventType, CommonClass | null> = {
  "session.started": null,
  "session.heartbeat": null,
  "page.viewed": null,
  "decor.pressed": null,
  "site_page.opened": null,
  "site_page.left": null,
  "site_page.setting_changed": null,
  "site_page.item_opened": null,
  "site_page.action_pressed": null,
  "search.submitted": null,
  "search.result_opened": null,
  "flow.step_completed": null,
  "flow.exited": null,
  "content.created": "write",
  "story.viewed": "look",
  "content.reposted": "react",
  "content.unreposted": "react",
  "content.liked": "react",
  "content.unliked": "react",
  "content.voted": "react",
  "content.flagged": "report",
  "content.unflagged": "report",
  "content.opened": "look",
  "content.link_opened": "look",
  "content.revealed": "look",
  "content.saved": "react",
  "content.unsaved": "react",
  "content.thread_muted": null,
  "content.label_shown": "look",
  "content.unfolded": "look",
  "content.label_answered": "react",
  "rules.opened": "look",
  "content.thread_unmuted": null,
  "content.hidden": null,
  "content.unhidden": null,
  "content.poll_voted": "vote",
  "content.shared": "react",
  "content.viewed": "look",
  "preroll.watched": "look",
  "ad.why_opened": null,
  "video.watched": "look",
  "actor.followed": "react",
  "actor.unfollowed": "react",
  "actor.muted": null,
  "actor.unmuted": null,
  "actor.close_friend_added": "react",
  "actor.close_friend_removed": "react",
  "content.note_rated": "react",
  "actor.blocked": null,
  "actor.unblocked": null,
  "actor.reported": "report",
  "profile.updated": null,
  "notifications.viewed": "look",
  "notifications.filtered": null,
  "messages.opened": "look",
  "app.opened": null,
  "app.closed": null,
  "push.permission": null,
  "push.sent": null,
  "push.opened": null,
  "question.answered": "answer",
  "question.dismissed": null,
  "moderation.warning_acknowledged": "moderate",
  "moderation.rule_fired": "moderate",
  "moderation.confirm_answered": "moderate",
  "moderation.removed_live": "moderate",
  "moderation.appealed": "moderate",
  "world.joined": "join",
  "member.withdrawn": "withdraw",
  // When a vote opens or closes is in events.csv, and not the record: the Long Commons did it.
  "vote.opened": null,
  "vote.closed": null,
  "vote.cast": "vote",
  "motion.raised": "vote",
  "stream.hearted": "react",
  "stream.chat_refused": "message",
  "stream.joined": "look",
  "space.joined": "join",
  "space.left": "leave",
  "space.flair_chosen": null,
  "feed.sort_changed": null,
  "comments.sort_changed": null,
  "reaction.scheduled": null,
};

/**
 * An event's class. Making something is one event type in Truman, so what was made decides: a
 * comment is a reply, a message or a chat line is a message, and anything else is writing.
 */
export function classOf(type: EventType, payload: unknown): CommonClass | null {
  if (type === "content.created") {
    const kind = (payload as { kind?: string } | null)?.kind;
    // A line in a stream's chat is said to everyone there, as a message in a chat room is.
    return kind === "comment"
      ? "reply"
      : kind === "message" || kind === "chat"
        ? "message"
        : "write";
  }
  return EVENT_CLASSES[type];
}
