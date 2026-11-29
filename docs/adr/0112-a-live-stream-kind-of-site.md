# 112. A live stream kind of site

## Context

Chat on a streaming site is where a lot of behavior worth studying happens: harassment of a streamer, pile-ons, bystanders, and moderation, all fast and in front of everyone. A study can't run those on a real one. Truman's six kinds of site had two for video (ADR 95, 96), and neither is live: a video there can be paused, dragged, and watched again.

The design is in the project's notes, as "Live stream design", approved on 2026-11-28. It splits the work into four pull requests. This is the first: streams you can watch. Chat, moderation in chat, and the builder's chat editor come next, and get their own records where they make choices of their own.

## Decision

- **A seventh kind of site, "Live stream".** Its layout key is `live` and its template is `liveStream`. In the code, things about streams are named `stream`, since "live" already means live updates in a shared world (ADR 68) and a live community (ADR 102).
- **It looks like a streaming site without copying one.** It's dark, since these sites are watched in the dark. Its accent is a blue (`#0369a1`) that no other kind uses and no real streaming site owns. The design said teal, but short posts already has teal.
- **It has no feed of posts.** Home is its channels: the live ones first, then any about to start, then the ones that are offline. Someone's page is their channel.
- **A stream is a post with a video,** marked by five new `posts.csv` columns: `streamVisit`, `streamMinutesIn`, `streamViewersFrom`, `streamViewersTo`, and `streamCategory`. Its poster is its channel. It needs a title.
- **A study decides what's on at each visit.**
  - A visit is a stretch of use with no gap longer than 30 minutes, which a study can change (`visitGapMinutes`). The 30 isn't written into a study that doesn't say, so saving an older study again still finds it unchanged. The server keeps them, in `visits`. On this kind of site the page reporting in keeps a visit open, and coming back after the gap starts the next.
  - A stream is on one visit. It began `streamMinutesIn` minutes before that visit started, or begins that long after if the number is negative.
  - From there it runs on the real clock, whether or not its page is open. Leaving and coming back, or reloading, finds it where the clock says. When its video's length is used up it's over, and it stays over.
  - A visit the study gave nothing has every channel offline. Validation warns when that's the first visit.
- **The player only plays live.** The server says how far in the stream is and how long it is, and the page keeps the video there as the clock moves. It counts from the server's answer and not from the device's own idea of the time, so a phone whose clock is wrong still plays in step, and the server alone decides when a stream is over. There's no pause, no dragging, and no speed. Sound, captions, and full screen are the viewer's. After a stall, or a tab left in the background, it jumps forward to live. Keys and headset buttons that pause or skip do nothing.
- **A viewer count** goes from one number toward another over the stream, with a small wobble worked out from the world's seed and the moment, so a reload shows the same count.
- **A stream's video can be an hour and 1 GB.** Other videos stay at 10 minutes and 200 MB (ADR 94). It counts against the lab's room for videos as any does (ADR 100).
- **A stream is only ever on its channel.** It isn't in the feed, on a profile's list of posts, or on a post's own page, where it would be an ordinary video with controls.
- **Being there is recorded by the server.** While a live channel is open and its tab is in front, its page says so every five seconds. A tab left in the background isn't counted as watching. The server keeps a spell for each stretch of that (`stream_spells`): when they joined and where the stream was, and when the page was last heard from and where it was then. Joining is an event, `stream.joined`. A gap of more than 15 seconds starts a new spell. `video.watched` is still sent, with the surface `stream`, for sound and captions.
- **Following a channel** is following, recorded as it always is.
- **One participant to a world, for now.** A stream's start is each participant's own, from their visit. A study with shared worlds and this kind of site is an error.
- **A sample,** with four made-up channels and two short streams joined from the NASA clips the video sample already uses.

## Alternatives considered

- **A stream's time counted from the study's start,** like everything else scripted. Then a stream at 0:00 is live on someone's first visit and over for good by the next day, and nothing could be on when they come back. Counting from the visit is what lets a study give each visit its own.
- **A stream that repeats on later visits.** Every record and every beat would have to say which showing it meant. A study that wants the same video twice lists it twice.
- **Working out visits from the event log each time.** It would need no table, but every page load on this kind of site would read back through someone's events.
- **Letting the browser say when someone left.** A browser sends `video.watched` once, as a spell of watching ends, and a phone that kills the tab never sends it. Hearing from the page every few seconds is right to within those seconds whatever happens to the tab.
- **The browser's own video controls, with the bar hidden.** They can be brought back from a menu or a keyboard. The player has no controls of its own to bring back, and puts the video back where it belongs if it's moved.
- **Real live video.** A study needs every participant to see what the research team chose, at a moment they chose.

## Consequences

- Pull requests to come: chat beside the stream, moderation in chat, and the builder's chat editor with the export's chat sheet. Until then a channel has a stream and no chat.
- The page will say it's there every two seconds once chat is fetched that often.
- A 1 GB upload hasn't been tried through the real network path. It has to be, on staging, before the limit is announced.
- Visits exist only on this kind of site. Another kind that wanted them would turn them on where its page reports in.
- The sample's streams are a couple of minutes long, so they end quickly. A real one can be an hour.
- Neither page has been looked at on a phone's width, and the player hasn't been tried in Safari or on a phone.
- The video is an ordinary file at an ordinary address, as every video in Truman is. Someone who opens their browser's developer tools can find it and play it from the start. The page never offers that, which is the bar set here. Closing it would mean serving video in pieces as it "airs", which is a different piece of work.
- A study can't set `visitGapMinutes` in the builder yet, only in `study.yaml`.
- Uploading with the stream limit isn't tied to the draft being a live stream site. The lab's room for videos still applies.
