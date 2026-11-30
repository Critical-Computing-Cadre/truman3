# A live stream study

A live stream site is where chat is the behavior: someone is broadcasting, a chat runs beside them, and moderators act in front of everyone. This page walks through building a study on one. [Kinds of site](/guide/kinds-of-site#live-stream) has the details of each part.

## Start from the sample

On **New study**, choose **Live stream** and **Sample content**. You get four channels, two streams on the first visit and two on the second, a short scripted chat, and a few beats: someone says hello back, a moderator posts a reminder and pins it, slow mode comes on, and one line is removed.

Open it with **Try as a participant** to see what your participants will. Then change it into your study.

## Streams

A stream is a post with a video, marked as a stream. Its poster is its channel.

1. In the builder, add a post and give it a video and a title. A stream's video can be up to an hour and 1 GB.
2. Open the post's **Details** and tick **This video is a live stream**.
3. Say which visit it's on and how many minutes in it is when they arrive.

The video then plays as if it were happening now. A participant can't pause it or go back, and it's over when the video ends. See [Kinds of site](/guide/kinds-of-site#live-stream) for visits, the viewer count, and what a channel shows when it's offline.

## Writing the chat

There are two ways. Pick one for each stream: uploading a sheet for a stream replaces whatever chat that stream had, including lines written in the builder.

### In the builder

Under a stream's **Details**, press **Write its chat** or **Edit its chat**. The page has three parts:

- **The video,** with ordinary controls, so you can move to any moment.
- **The chat at that moment,** as someone in the condition you pick would have it. Play the video and the chat plays with it.
- **Every line by time.** Press a line's time to move the video there. Press **Change** to change when it's said, who says it, what they say, when a moderator removes it, or which conditions it's for.

To add a line, move the video to the moment, choose who says it, type it, and press **Add a line**.

The playback shows what's written on that page, from the stream's start. A participant who arrives partway through sees only the last 30 seconds of it. It doesn't show what beats do, such as an answer to the participant, a pinned message, or slow mode. Use **Try as a participant** to see those.

### In a sheet

For a long chat, a sheet is quicker. Fill in `chat.csv` and upload it with **Add from sheets**:

| Column       | What it is                                                        |
| ------------ | ----------------------------------------------------------------- |
| `stream`     | The stream's post, by its `id` in `posts.csv`                     |
| `actor`      | Who says it, by username                                          |
| `seconds`    | How far into the stream, such as `90` or `1:30`                   |
| `text`       | What they say, up to 500 characters                               |
| `id`         | Optional. Needed only if a beat points at this line               |
| `condition`  | Optional. Limits the line to some conditions                      |
| `removed_at` | Optional. When a moderator removes it, in seconds into the stream |

Uploading `chat.csv` replaces the chat of every stream it names, and leaves other streams' chats alone. If that wasn't what you meant, undo the upload under **Recent changes** and the old lines come back. A stream can have up to 5,000 lines.

## Answering the participant, and moderating

Both are [beats](/guide/beats). A beat can wait for the participant to chat, or for a moment in the stream, and can differ by condition.

- **An answer** is a `comment` on what they said. It lands a few seconds later, as a reply in a real chat would.
- **A moderator** can remove a line, time someone out, pin a message, or turn on slow mode. See [Moderating a stream's chat](/guide/beats#moderating-a-stream-s-chat).

A typical design gives every condition the same stream and the same chat, and varies only what the moderator does.

## Checking it

- **Try as a participant** on the study's card plays it as live. Come back after 30 minutes away to see the second visit, or set a shorter gap while you test.
- **`pnpm study validate`** and the builder's list of things to check both catch a line timed after its video ends, a line by someone who isn't in the cast, and a first visit with nothing live.

## What you get

Everything is in the download described in [Your data](/guide/data). For a live stream study, look at:

| File                | What it tells you                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `stream_spells.csv` | When each person was on each stream, and how far into it they joined and left                                         |
| `chat.csv`          | Every line said in someone's world: what they wrote, and what the cast said back to them                              |
| `chat_seen.csv`     | Every line that went by while they were on a stream, and whether a moderator had removed it by then                   |
| `events.csv`        | Hearts (`stream.hearted`), lines a timeout or slow mode refused (`stream.chat_refused`), follows, reports, and blocks |
| `beat_runs.csv`     | What each beat did for each person, and when                                                                          |

`chat_seen.csv` is worked out from when the page was open and when each line was due. It says what was in chat in front of them, not what they read. A line that was pinned above the chat while they were there is listed whenever it was said, with when it was pinned.
