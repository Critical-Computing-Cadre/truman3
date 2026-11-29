# 111. Seats, and a world's record

## Context

ADR 110 let something outside Truman make a study's shared worlds, with a commons grant. This is the rest of what a commons study needs to start: putting member accounts in those worlds that something outside acts as, and reading what happened there. The Long Commons calls these doors two and three.

Truman already has accounts it runs itself: the scripted cast, and the cast Christof improvises for. And it has participants. An account that an outside agent acts as is neither. It's a member of the community like a participant, and it isn't a person in the study.

## Decision

- **A seat is an actor with a driver of its own, `outside`,** and a row in `seats`. It's in one made world. It has a kind: `resident`, a member from outside, or `stand-in`, a model playing a participant in a simulated world. Stand-ins are refused until simulated worlds exist, so one never sits beside real people by accident.
- **A seat is never a participant.** It has no row in `participants`, `sessions`, `assignments`, `world_memberships`, or `beat_runs`. It doesn't count toward a world's size. A world can have 50.
- **Routes,** under `/commons/v0` with the grant:
  - `POST /worlds/{id}/seats`, `POST /seats/{id}/pause` and `/resume`, `DELETE /seats/{id}`.
  - `GET /seats/{id}/catalog`: what it can do and see, each with a common class and a JSON Schema for its input. It follows the study's features, so a study without likes has no `like`.
  - `POST /seats/{id}/act` and `/look`.
  - `GET /worlds/{id}/record`.
- **Acting goes through the routes participants use.**
  - The commons route turns an action into the request a participant's browser would send, and passes it to the same app inside the server, naming the seat as the one acting.
  - The seat is named in the request's `env`, under a symbol only `apps/api/src/participants/session.ts` makes. Nothing arriving over HTTP can set it: not a header, a cookie, a body, or an address.
  - So there's one implementation of each action, and a rule a participant meets, a seat meets.
  - The acting context's `participantId` is `null` for a seat. Each place that read it either works without one, or is for participants only: the study's flow, exit links, what a browser reports, uploads, and decision points.
- **What applies to a seat:** the study's features, automatic rules, moderation, removal by a researcher, and a paused or closed world. A rule that asks "are you sure?" is a refusal, since a seat can't answer it.
- **What doesn't:** what the study does to each participant. Scripted reactions to their posts, a moderator's scripted answers to their flags, reports, and appeals, beats that run once for each participant, and `ask` questions. A seat's own action can still set off, or notice, a beat that's for the whole world.
- **The same action twice happens once.** The caller's `clientId` and the seat make the event's ID, which a world already keeps unique. A repeat returns what the first did, even if the seat has been paused or the world closed since: the caller is asking what happened, not to do it again. The answer is the event's number and, where the action made something, its ID.
- **Looking leaves no trace.** A look is the participant's own read route, called for the seat. It writes no event, marks nothing read, and isn't recorded as something the seat was shown. Like any member's visit, it can be the moment a beat for the whole world that has come due gets carried out.
- **What a seat sees names people twice.** Wherever a look's answer has a username, the member's pseudonym is put beside it: the same one the record uses. A seat sees the usernames and profiles participants chose, as any member does, so a study with seats has to say in its consent that AI agents will read what participants post and the username they chose.
- **Refusals** are checked in a fixed order: grant, seat, the world's state, the seat being paused, the action, its input. Then the site's own answer: something missing or malformed is `invalid`, and anything else the site refuses is `rule`, with the site's message. If the site fails, that's a 500, not a refusal, so a caller tries again.
- **A seat or world that isn't the grant's is 404 `not-found`,** in the same words whether it's another study's, was removed, or never existed. This follows the Long Commons contract, and changes ADR 110's 403 for worlds too.
- **Researchers see and stop them.** The Monitor's list of what's being written marks outside accounts, and Remove works on what they write. The Commons page lists a study's seats, and a researcher can remove one. An agent's token can list them and can't remove one.
- **The export** marks a seat's content with `origin: outside`, with no participant. A seat is in no other file.
- **The record** is one made world's events, oldest first, a page at a time after a cursor.
  - **Order.** The database numbers each event in a made world as it's saved (`events.record_seq`, migration 0078). A trigger takes the world's row and then a lock for that world, held until the transaction ends, before it gives the number. Joining a world takes them in the same order, which keeps someone arriving and someone acting from deadlocking. So a later number is never visible before an earlier one, and "everything after N" misses nothing. Events in other worlds take no lock and get no number.
  - **Who.** A pseudonym and a kind, for the one who did it and for a member it was done to. A participant's pseudonym is their participant ID, which is what exports use, so the record joins to the export. The cast's and a seat's is their actor's ID. Kind is `participant`, `cast`, `resident`, `stand-in`, or `platform`.
  - **What.** Truman's own name for the event, and one of twelve common classes, from a table in `packages/core/src/event-classes.ts`. A test fails if a new event type isn't in it.
  - **Left out:** sessions, devices, the study's flow, push, what Truman scheduled, and a member's private settings such as muting, hiding, blocking, and sorting.
  - **Words.** Truman's events don't hold text. For an event that made a post, comment, or message, the record adds its text as it is now. If it's since been removed or withdrawn, it comes back `wiped` with none.
  - **Never:** a recruitment ID, an email, an IP address, or device details. Nor what someone wrote for a moderator or the research team and not for the community: words a rule stopped them posting, an appeal, the reason for a report, and their answers to the study's questions.
- **The cast in the record.** In a made world, what Christof makes the cast post or reply as the world runs is an event now. Scripted posts that come due by their time aren't: nothing runs at that moment, and whoever made the world already has them, in the saved version.
- **Withdrawal** deletes the person's events, as it always has. In a made world it also writes one `member.withdrawn` event, naming them by the ID their events carried, so whoever kept a copy knows to drop it.

## Alternatives considered

- **A seat as a hidden participant with a session.** The least new code. But a seat would then be in every place participants are counted or acted on: limits, exports, Prolific, reminders, completion. Each would need an exclusion, and one missed puts a model in the participant data.
- **Separate handlers for seats.** The rules would be written twice and drift apart.
- **A header or internal token to name the seat.** Either can leak or be guessed. A symbol in the request's `env` can't be sent at all.
- **Keeping an emptied stub of each of a withdrawn person's events,** so counts in the record stay the same. Truman would then hold a trace of what a withdrawn person did, which it doesn't now.
- **An event for every scripted post as it comes due.** It would need something running on a timer for every world. The saved version already says what they are and when.
- **Ordering by the event's own number.** Numbers are handed out before a row is saved, so a reader can see 12 before 11 exists and move past it.
- **Taking the lock in the API** before inserting. The number is given inside the insert, so the lock has to be taken there too.

## Where this differs from the Long Commons phase 0 shapes

The contract's version 0.2 has since taken Truman's side on stand-ins, withdrawal, and scripted posts, and Truman follows it on the rest, so `about` says 0.2. The Long Commons runs the contract's tests against a running Truman from its own repository, since Truman is public and that one isn't yet. What's still different:

- Stand-ins are refused in worlds that aren't simulated.
- A withdrawn person's earlier events are gone from the record, not returned emptied.
- Scripted posts aren't in the record.
- Answers to the study's questions, appeals, and reports' reasons aren't in the record.
- There's no `read_thread`: the feed carries each post's comments.
- An event's `cursor` isn't its `id`.

## What it leaves out

- Images, video, polls, and stories from a seat. It's words only.
- A private message's text is in the record, as it is in the researcher's export. Whoever holds the grant can read the direct messages in that world.
- A live community's posts get no event, since live communities aren't written for shared worlds yet.
- Events saved in a made world before migration 0078 have no number, and aren't in the record.
- Migrations 0077 and 0078 replace a check on `events` and build an index on it. Migrations run together in one transaction, so `events` is locked for reading and writing for as long as both take. On a Truman with a very large events table, deploy this at a quiet time.
- The doors still closed: civic parts, scheduled events, and a clock the caller moves.
