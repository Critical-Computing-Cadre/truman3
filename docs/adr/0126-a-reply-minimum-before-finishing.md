# 126. A number of posts to reply to before finishing the feed

## Context

A feed step ends in one of two ways. Someone presses Finish once `finishAfterMinutes` has passed, or the study's length runs out and they move on by themselves. Some studies need people to do something in the feed first. The UCL reply-prompt pilot (December 2026) asks people to reply to at least six different posts before its survey, and ran on its own copy of Truman to do it. Other studies could use the same thing, so it comes into Truman as a setting, off unless a study turns it on. The choices below were agreed in issue #249.

## Decision

A feed step setting, `minRepliedPosts`, a whole number. On the builder's Settings page, it's next to the finish time.

- **What counts.** The different posts someone has replied to. A reply counts toward the post at the top of its thread, so a reply to a reply counts for that post, and several replies on one post count once. Any post that isn't theirs counts: the study's own posts and, in a shared world, other participants' posts. Replies on their own posts don't.
- **Only replies.** Likes, posts of their own, and other actions don't count.
- **Quotes aren't followed.** A quote is a post of its own, not a reply. Quoting a post doesn't count toward it, and a reply under a quote post counts toward the quote post, not the one it quotes.
- **Held replies count.** A reply that a moderation rule holds for review counts as soon as it's written. Whether it's shown is up to the rule, and that shouldn't decide whether someone can leave. So a reply the rule later takes down still counts. A reply someone deletes themselves doesn't.
- **With a time.** A step that sets both needs both.
- **The study's length still moves people on.** Once it has passed, people go on to the steps after the feed, whether they reached the number or not, as they do today. Nobody is stuck in the feed.
- **What participants see.** A count at the top of every page of the participant site while they're on the feed step, including their profile, messages and notifications, such as "Replied to 2 of 6 required posts.", which a screen reader reads out when it changes. At the number, it says they can finish now, with a larger Finish button under it. With a minimum, that's the only Finish button: the small one at the top doesn't show. Finishing early is refused, saying how many more posts they need.
- **What's recorded.** Each reply was already recorded, as `content.created`. When someone leaves a feed step with a minimum, `flow.step_completed` also has `repliedPosts`, the count at that moment.

## Alternatives

- **Keep people in the feed after the study's length until they reach the number**, as the UCL copy did. Someone who couldn't or wouldn't reply would be stuck, and never reach the debriefing or survey.
- **Count only the study's own posts**, as the UCL copy did. In a shared world, replying to another participant is the same thing as replying to the cast.
- **Follow quotes**, so a reply under a quote counts toward the post it quotes, as the UCL copy did. "The post at the top of the thread" is easier for researchers to explain.
- **Count only replies that are shown.** Then a moderation rule would change how long people stay, which mixes two manipulations in a study that compares conditions with different rules.
- **A minimum for any action, such as likes or posts.** Nothing needs it yet. Others could follow the same shape if a study asks.
- **Leave the count to the export.** It can be worked out from the replies, but the number at the moment someone left is easier to check against the rule, and doesn't need threads rebuilt.
- **The count on the feed page only.** Finish would be out of reach on the other pages, and people would have to go back to the feed to see how many they'd done.
- **A larger Finish button on every feed step that has one.** That would change how studies already running look. It's only where a minimum is set.
- **Keep the small Finish button too.** Two buttons that do one thing.

## Consequences

- Leaving it out changes nothing, so existing studies and saved versions work as before.
- `pnpm study validate`, and the builder, warn when a feed step sets a minimum but comments are off in a condition, since people there can't reach it and stay until the study ends.
- The count is worked out from the content table, with a query that climbs each of the person's replies to the top of its thread. It runs when the flow is checked or someone presses Finish, and only for someone on a feed step with a minimum.
- The count covers replies already in the database, so a reply someone deletes lowers it again.
