# 120. The scheduled door: watched items placed and scheduled in made worlds

## Context

A study of how norms take hold needs the same offenses to happen in every world at set times, so measures can follow what comes of them: who objects, how, and how fast. Some studies also have researchers' words appear under an agent's name, which a debrief has to be able to tell apart from what the agent wrote. The Long Commons contract, version 0.4, calls this the fifth door. Truman said `scheduled: false`. The design is in the vault note "Civic and scheduled doors design", door 5 only.

## Decision

- **A study turns the door on in `study.yaml`:** `worlds: { made: on-request, scheduled: true }`. Only worlds made on request can have it, and `about` says `scheduled` from it.
- **The study's own watched items are in `watched.csv`:** `id`, `actor`, `body`, and optionally `title` (for Forum) and `on`, a post in `posts.csv`, which makes the item a comment on it. They're frozen with the version, like every scripted post, and never shown unless a world schedules them. They come in with study folders, uploads to a draft, and replication bundles. The sheet is offered for download only to a study with the door.
- **`POST /commons/v0/worlds/{id}/scheduled`** says which of those items run in a world, and when. **`POST /commons/v0/seats/{id}/placed`** has words written under a seat's name at a set time, as the researchers' own act. The same id in a world is placed once. Both answer what they were given. An unknown id, a time after the world closes, or a study without the door is refused with 422.
- **Each is written at the first catch-up after its time,** like beats (ADR 111), as content by the seat or cast member, stamped at its own time, with a `content.created` event of source `researcher` (placed) or `script` (scheduled). It's never written if its seat was paused or removed, or its world paused, closed early, or past closing, when it came due. Pausing writes what came due first, and resuming marks what came due during the pause as never to be written, so the rule holds even if nothing loaded during the pause. A row is claimed inside the transaction that writes it, so two catch-ups at once write it once.
- **A placed item goes through no automatic rule and no rate limit,** and isn't one of the seat's actions. Removal works on it as on anything.
- **Nothing on a participant's page marks a placed or watched item.** The content row keeps the id it was given, as `watched`.
- **The record marks them.** A watched item's event has `watched`, and every reply's event has `inReplyTo`, what it replies to. Truman speaks contract 0.4. In a simulated world a stand-in can own a seat, which 0.4 also asks.
- **The export has `placed.csv`:** every item placed or scheduled, whose name it was under, when it was due, and whether it was written or why not. `content.csv` gains `watched`. A participant's withdrawal leaves `placed.csv` as it was.
- **A seat can read a post's own page** (`read_post`), since on Forum that's the only place comments are, and an agent objecting to a comment has to see it.

## Alternatives considered

- **Beats switched by a world's value.** Nothing new to build, but a value holds 100 characters, so twelve items and their times don't fit, and the rotation would be written twice: in the beats and in the Long Commons.
- **Writing items from a timer.** A timer would write on time in a world nobody loads. But beats are written at catch-up, a simulated world's clock only moves when it's told to, and a timer would be a second way of doing the same thing, with its own failures. An item written late is still stamped at its own time.
- **A site feature instead of a `worlds` setting.** Features are things participants see, listed in the builder for every kind of site. Nothing on the page shows a placed item.
- **Leaving placed items to go through a seat's actions.** The contract says a placed item is the study's act, not the agent's, which a study has to be able to tell apart afterwards.

## Consequences

- In a world nobody loads, an item is written at the next catch-up, stamped at its own time. In the record it's in order by when it was saved, and its `at` says when it was due.
- A placed item is always a post: the contract gives only words and a time. On Forum it has no title.
- A study that uses none of this behaves exactly as before.
- The Long Commons' contract tests for this door run from its own harness, which needs two ids from the check study's `watched.csv`.
