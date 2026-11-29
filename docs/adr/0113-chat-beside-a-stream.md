# 113. Chat beside a stream

## Context

ADR 112 added a kind of site where a video plays as a live stream. On these sites the chat beside the stream is where the behavior worth studying is: harassment, pile-ons, bystanders, moderation. This is the second of four pull requests in the project's "Live stream design": the chat itself. What moderators do in it comes next, and the builder's chat editor and the export's chat sheet after that.

A study needs three things from chat. Scripted lines have to go by in step with the video. The participant has to be able to join in, and be answered. And the record has to be able to say which lines someone could have seen before they wrote theirs.

## Decision

- **A chat line is its own kind of content, `chat`, under the stream's post.**
  - A scripted line is one row for the study, however many take part. It's timed in seconds into the stream, not into the study.
  - A line the participant sends, or a beat makes, is a row in their world, with the moment it was said.
  - It's never in a feed, on a profile, in a comment list, or in a comment count. It can't be liked or replied to as a post can.
- **Scripted chat comes from `chat.csv`:** `stream` (the post's id), `actor`, `seconds` (or `m:ss`), `text`, and optionally `id`, `condition`, and `class`. A stream can have 5,000 lines. A study without the sheet is saved exactly as before.
- **The page asks every two seconds,** on the same request that says it's there (ADR 112). The answer carries:
  - the scripted lines from where the page had got to through a minute ahead, which the page shows each at its second by the stream's clock, so chat and video can't drift apart;
  - what's been said in this world since it last asked.
- **Someone arriving sees the last 30 seconds' worth,** and never a line from before that, whatever the page asks for.
- **Chat only ever adds at the bottom.** The page drops a line it already has, by its ID, so a reload or a repeated ask never shows one twice.
- **A participant's line** is up to 200 characters, shows at once, and is recorded as `content.created` with the kind `chat` and how far in the stream was. The same request sent twice is one line.
- **The cast answers through beats,** as on every kind of site, with two new things to wait for:
  - `when: { participant: chat }`, with `nth` as other actions have. Add `stream` to count only their lines in that stream's chat.
  - `when: { stream: <post id>, seconds: 40 }`: forty seconds into that stream, by the stream's clock.
  - A `comment` aimed at a stream, or at a line in its chat, is a line in that chat.
- **How fast an answer lands.** Beats that are due and need no model are carried out each time the stream's page asks, so a fixed or rehearsed line lands within a couple of seconds. A line a model writes is still written in the background. While a stream is open the page gives it that chance every 5 seconds, not 30.
- **A line takes its place when it arrives,** not when it was due, and the beat's run keeps when it was due. The exception is a line due more than 30 seconds before it's made: that counts as already said, keeps its time, and isn't shown to someone arriving now. A beat set for a moment before they arrived is one of those.
- **Hearts.** A participant can send one again and again. Each is recorded as `stream.hearted`, at most one a second for each participant.
- **Report and block** are on a menu on each line, where the study has them. They're the same features and events as for anyone's profile. Someone blocked is gone from chat at once.
- **A moderator's lines** carry a mark, from the cast's existing `moderator` and `badge`.
- **Chat goes through the builder untouched.** A line is a draft item of its own kind, so starting from a sample, uploading `chat.csv`, saving a version, and opening it again all keep the lines. They can't be edited there yet.

## Alternatives considered

- **Chat lines as ordinary comments.** Less new at first, but every place that counts, lists, sorts, or notifies about comments would need to know these are different, and a missed one shows thousands of comments on a post.
- **Tables and events of chat's own.** Clean and fast, but beats, model-written lines, moderation, reporting, and the export would each be built a second time.
- **The scripted chat as a file sent to the page.** Lightest, but a scripted line then isn't a thing a moderator can remove or a participant can report.
- **An event for every line a participant was shown.** Thousands of rows for nothing new. What someone could have seen follows from when they were on the stream (ADR 112) and the lines' times.
- **A strict cursor for what's arrived.** A line can be saved a moment after the time it carries, so a strict cursor can skip one. Looking a few seconds back and dropping repeats on the page can't.
- **A live connection instead of asking every two seconds.** It's what a shared world would use. With one participant to a world, asking is simpler and is also the record of being there.

## Consequences

- Still to come: removing a line, timing someone out, pinning a message, and slow mode; then editing chat in the builder and a `chat` sheet in the export.
- A beat for a moment in a stream is only noticed while that stream's page is open. That's enough for lines, which would count as already said by the time the page opened. Pins and slow mode will need noticing on arrival.
- An answer that takes a model more than 30 seconds to write would count as already said, and not show. Nothing takes that long today, but it's a rule to revisit when a model writes chat as it goes.
- A stream's scripted lines for a minute ahead are sent to the page before they show. Someone using their browser's developer tools could read ahead.
- Automatic rules, posts held for approval, and appeals don't apply to chat.
- `content.csv` has chat lines as rows of the kind `chat`. The summary's count of comments leaves them out.
