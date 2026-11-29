# 114. Moderation in a stream's chat

## Context

ADR 113 put a chat beside a live stream. A study of these sites needs what their moderators do in chat: remove a line, time someone out, pin a message, and turn on slow mode. This is the third of four pull requests in the project's "Live stream design".

Truman already has moderation for posts and comments. A removal, a label, a warning, or a ban is a row in `notifications`, written by a beat or a scripted sheet, and feeds read what's in force from those rows. Chat's moderation is different in two ways. It has lengths of time. And it has to be in force for someone who arrives after it happened.

## Decision

- **Three new things a beat can do,** on a Live stream site only:
  - `timeout`: `who` (someone in the cast, or `participant`), `for` (seconds), and an optional `reason`.
  - `pin`: a line in chat, with an optional `for`.
  - `slow`: a stream, with `every` (seconds between the participant's lines). `every: 0` turns it off.
- **`remove` works on a line in chat** as it does on a post. It needs the `removal` feature, as any removal does. The three new actions need nothing turned on.
- **Each is a row in `notifications`,** with three new types and one new column, `amount_ms`, for the length of time. Nothing else is stored. What's in force at a moment is worked out from the rows due by then:
  - a line is removed if it has a `remove` row;
  - the pin is the newest `pin` row for the stream, unless it has run out or its line was removed;
  - slow mode is the newest `slow` row for the stream;
  - someone is timed out while a `timeout` row for them hasn't run out.
- **A removed line keeps its place,** as "message removed by a moderator". Its words aren't sent to the page.
- **A timeout of the participant** makes the server refuse their lines until it's over. The chat box says so, with the reason, and counts down. Each refused line is recorded as `stream.chat_refused`, without its words.
- **A timeout of someone in the cast** clears their earlier lines to "message removed", and their lines due during it don't show.
- **A timeout covers every chat in the world,** not one channel.
- **Slow mode applies to the participant only,** since the cast's lines are scripted. It counts from their last line on that stream. Their sends are taken one at a time, so two sent at once can't both get through.
- **A retry of a line that was taken still returns that line,** whatever has happened since.
- **A scripted line can be removed on a timer** with a `removed_at` column in `chat.csv`, with no beat. It's kept on the line's row as `removed_offset_ms`.
- **The page is told what's in force each time it asks,** every two seconds, and applies it to the lines it already has. The server applies the same function to what it sends, so they can't disagree.
- **Arriving partway through,** everything set earlier is in force on the first ask. Beats for moments the stream has passed are noticed then (ADR 113), before the chat is read.
- **None of it is a notification to the participant.** A removal of a chat line is left off the Notifications page and its count. It shows in chat, where it happened.

## Alternatives considered

- **A table for chat's state** (one row for a stream's pin, its slow mode, each timeout). Faster to read, but a second place for moderation to be written, and the history of what was in force when would need keeping as well. The rows are few, and reading them every two seconds is one query.
- **Using `ban` for a timeout.** A ban is of the cast only, for good, and from the whole site.
- **Sending a removed line's words and hiding them on the page.** Simpler, but anyone could read them in their browser's developer tools.
- **Clearing the participant's own lines when they're timed out,** as some sites do. The design doesn't ask for it, and it removes what they'd want to see was said.
- **A separate `unpin` action.** `for` on the pin, or a newer pin, covers it with one less thing to learn.

## Consequences

- A line sent in the couple of seconds between a beat that times them out being set off and the page next asking gets through, since beats are carried out when the page asks.
- A scripted line that's sent to the page ahead of its second, and then removed, was in the browser for up to a minute. The page doesn't show it, but it could be read ahead, as ADR 113 already accepts.
- `for` and `every` are whole seconds. A beat has no reader for `m:ss`.
- Automatic rules, posts held for approval, and appeals still don't apply to chat.
- Still to come: editing chat in the builder, and a `chat` sheet in the export that says, for each line someone could have seen, whether it had been removed by then.
