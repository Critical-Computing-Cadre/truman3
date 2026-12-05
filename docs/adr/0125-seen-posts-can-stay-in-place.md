# 125. A shuffled feed can keep posts someone has seen in place

## Context

The `shuffle` ranker gives each person their own random order, and puts posts they've seen below the ones they haven't. A post counts as seen once it has been on screen for a moment (`content.viewed`). That suits a study where people browse and come back: each visit starts with something new.

The UCL reply-prompt pilot (December 2026) asks people to reply to six different posts. In its walkthrough, opening a post and going back brought a different set of posts to the top, because the ones just read had moved down. Once, the post under the pointer changed as it was clicked, and a different post opened. People hunting for posts to reply to lose their place, and can reply to one they didn't mean to.

## Decision

A feed setting, `seenLast`, for the shuffle ranker. Left out, it's yes, and `shuffle` works as before. `seenLast: false` keeps each person's order as it was, wherever they've read. It can differ by condition, like the other feed settings, and the builder's Settings page has it under the shuffle ranker.

The ranker itself doesn't change, and keeps its version, so a study that ran on it before means the same thing now. The setting is saved with the study's version, so the data still says which order each person saw.

## Alternatives

- **Change `shuffle` to keep the order.** That changes what studies that have already run mean, and what a replication would get.
- **A new ranker, such as `fixedShuffle`.** It's the same order with one difference. A setting next to `reshuffleEachVisit` is easier to find, and doesn't double the ranker list for each option.
- **Keep the order only within one visit.** Closer to some platforms, but harder to explain in a methods section than "one order per person".

## Consequences

- Studies with a task in the feed, such as replying to a number of posts, can turn it off. Browsing studies keep the default.
- `pnpm study validate` warns when `seenLast` is set but no condition uses `shuffle`.
