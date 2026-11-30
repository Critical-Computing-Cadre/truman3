# 115. A chat editor in the builder, and chat in the export

## Context

ADR 113 put a chat beside a live stream, and ADR 114 let a study moderate it. Two things were left, and this is the last of the four pull requests in the project's "Live stream design":

- A stream's scripted chat could only be written as a sheet, `chat.csv`. Timing lines against a video by typing seconds into a spreadsheet is slow and easy to get wrong.
- The export had every chat line in `content.csv` and every spell of being on a stream in `stream_spells.csv`, and left the researcher to work out from those what a participant could have seen.

## Decision

**The builder gets a page for a stream's chat.**

- A stream's post links to it. The page has the video with ordinary controls, the chat as someone in a chosen condition would have it at the video's moment, and every line by time.
- A line is added at the video's moment. A line's time, speaker, words, removal time and conditions are changed where it is, one line open at a time. The video's clock is kept apart from the list, so a long list isn't drawn again as the video plays. This hasn't been measured with 5,000 lines.
- Lines are draft items of the kind `chat`, as ADR 113 made them, and go through the builder's ordinary item routes. So they save as they're made, are in the draft's history, and can be undone like anything else. One new route reads a stream's lines with its video.
- A post can't stop being a stream while it has chat lines, since they'd be left with nowhere to be seen or changed.
- Uploading `chat.csv` for a stream still replaces its lines (ADR 113), now as one change that can be undone, which brings the old lines back.
- Deleting a stream's post deletes its chat. A line can't be added to a post that isn't a stream, or past the 5,000th.
- **The playback shows what the lines themselves decide:** each at its second, for the chosen condition, and removed at its `removed_at`. It doesn't play what beats do. The page says so.

**The export gets two sheets, both worked out from what's already kept.**

- `chat.csv` has a row for each line said in a world: what a participant sent, and what the cast said to them through a beat, with the beat's name.
- `chat_seen.csv` has a row for each line that went by during one spell of being on a stream: the scripted lines from 30 seconds before they joined until they left, for their condition, and what was said in their world in that time. Each says how far into the stream a moderator removed it, if one had by the time they left. A line pinned above the chat at some point while they were there has a row whenever it was said, and says when it was pinned (`pinned_seconds_in`, added 2026-11-29: before that, a line pinned before someone joined was missing).
- A line by someone in the cast who was timed out when it was due has no row, since it was never in chat. What they'd said before is marked removed from when the timeout began.
- Times into a stream are counted from the visit's start and the stream's minutes in, which is exact. A spell alone keeps whole seconds.
- `chat_seen.csv` is written a spell at a time, so its size never sits in memory.

## Alternatives considered

- **The chat editor inside the post's own settings.** Nowhere to put a video and a list of thousands of lines beside the feed's other posts.
- **Playing beats back in the builder too.** Most beats wait for what a participant does, so there's nothing to play without one. Trying the study as a participant shows them truthfully.
- **Reusing the participant's chat panel for playback.** It carries a box, hearts and menus that do nothing in the builder, and it's drawn in the site's look, not the builder's. A plain list is less to get wrong.
- **An event for each line shown,** in place of working out `chat_seen.csv`. ADR 113 ruled this out: thousands of rows per person that say nothing the spells and the lines' times don't.
- **Putting "what they could have seen" in `impressions.csv`.** That sheet is a list sent to the browser at one moment. Chat goes by over time, so it needs a sheet whose rows are lines against a spell.

## Consequences

- `chat_seen.csv` says what was in chat while the page was open. It isn't proof that a line was read.
- It doesn't take blocking into account: a line by someone the participant had blocked is listed though it wasn't shown. The codebook says so and points at `actor.blocked`.
- It uses the condition a participant ended in. A study that re-randomizes partway through a stream would need the assignment's time taken into account.
- For a study with many participants and long chats, `chat_seen.csv` is the largest file in the export: a row for each line for each person who was there for it.
- The builder's playback and the server share no code beyond the lines' own times, so a change to how chat is moderated has to be made in both if the playback is to show it.
