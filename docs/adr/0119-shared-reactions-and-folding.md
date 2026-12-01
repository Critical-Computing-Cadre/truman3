# 119. Everyone's reactions count in a shared world, and comments can fold

## Context

Before shared worlds (ADR 67), each participant had a world of their own, so a post's score was the study's number, plus scripted votes, plus the viewer's own. Nobody else could vote. Shared worlds (ADR 67), made worlds (ADR 110) and seats (ADR 111) put several members in one world, but the feed still counted scores the old way. One member's vote never reached anyone else, and orders that read a score (`top`, `best`, `hot`, `rising`, `controversial`) ignored the community. Likes were half counted by accident: a like on a participant's post went through its notification, the liker saw it twice, and an unlike didn't take it back.

A study of how norms take hold in a community needs a downvote to signal something to everyone, and needs to ask whether a downvote that hides a comment changes what people infer.

## Decision

- **In a shared world, everyone's reactions count by default.** A post or comment's ups, downs and likes are the study's numbers, plus scripted reactions that have come due, plus every member's reactions in the world. Members are participants and residents' seats alike. Poll counts and karma count the same way. Someone's own vote still doesn't count toward their own karma.
- **It's a study setting, `feed.reactions`: `everyone` or `own`,** which a condition can override. Left out, it's `everyone`. With `own`, each person sees the study's numbers, scripted reactions and their own, as before. In a world of one the two are the same. The admin app shows it as "Whose reactions count" when a study shares or makes worlds.
- **Members' reactions are counted from what's stored.** Each is already a row in `content_interactions`, one per person, thing and kind. The feed counts every other member's rows when it's built, as it counts scripted reactions. An unvote, an unlike or a withdrawal takes a reaction away by itself. Someone banned stops counting.
- **A notification from a member never counts as a reaction,** in either setting. Notifications tell someone what happened, and nothing removes one on an unlike. This fixes the like counted twice.
- **`feed.foldBelow` folds comments below a score,** for everyone, the author included, as on Reddit. A folded comment shows who wrote it, when, "Comment hidden for its score." and a Show button. Its replies fold with it. Pressing Show is `content.unfolded`, a look. Posts never fold, and a comment that's removed or covered by a label isn't also folded. It needs votes and the Forum layout, the only one that draws a fold, and is off unless a study sets it. A condition can set its own line, but can't turn off a line the study sets, so a study comparing folding with none sets it per condition.
- **The record says what was counted.** `feed_impressions.reactions` is `everyone` or `own` in a shared world and empty in a world of one, and each item lists `foldedCommentIds`. The export has them as `reactions` and `folded_comment_ids` in `impressions.csv`.

## Alternatives considered

- **Keep a running total on each post.** Faster to read, but every reaction would write a total too, totals drift from the rows after a bug or a withdrawal, and the old API keeps running during a deploy (ADR 86) without updating them.
- **Count through notifications, as likes half did.** That was the bug: notifications are for telling someone, and nothing removes one on an unlike.
- **A third choice that counts residents apart from participants.** A study might want it, but none has asked, and it can be added as another value later.
- **Leave studies saved before this on `own`.** That would make the default depend on when a study was saved. No study had run with real participants in a shared world, and the demos are worlds of one, so nothing running changes.
- **Fold a comment for everyone but its author.** Each person would see a different page, which makes the fold harder to study.

## Consequences

- Counts in an existing shared world change once this is deployed: other members' votes appear, and a like given by a participant is no longer counted twice.
- Counts update when a page next loads or a live update arrives, as other shared-world changes do (ADR 67). There's no new live channel.
- Each feed in a shared world reads the world's reactions once. If that's slow with many members, an index on `content_interactions (world_id, kind)` is the next step.
- A seat's look counts everyone but the seat itself, whose own reactions come through its own state, the same as for a participant.
