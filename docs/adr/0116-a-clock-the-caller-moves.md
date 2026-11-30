# 116. Simulated worlds, on a clock the caller moves

## Context

ADR 110 and 111 let something outside Truman make a study's worlds, sit member accounts in them, and read what happened. That's enough to run a study with real people. It isn't enough to rehearse one. A project like the Long Commons wants to run many multi-day worlds, with models playing the participants, before any person joins one, and on the same software the people will later use. Waiting three real days for each rehearsal isn't workable.

The Long Commons calls this its sixth door: simulated worlds on a clock the caller moves. Its contract has eight tests for it, which Truman skipped.

What Truman had:

- **The API takes its clock as a setting,** and every participant route asks it what time it is (ADR 56). The scenario harness makes an API whose clock it moves.
- **That clock is one for the whole API.** The contract wants one for each world: two simulated worlds keep their own time.
- **Christof's beats are decided on demand.** `catchUp` decides every beat that has come due in a world, oldest first, and stamps each with its own due time. It runs when someone loads a page or acts.
- **Scripted posts appear by their time.** Nothing runs when one comes due.

## Decision

- **A simulation copy.** `SIMULATION=true` makes a Truman a simulation copy. Without it nothing here exists: no clock route, `about` says `clock: false`, and a simulated world or a stand-in is refused as before.
  - The server won't start with `SIMULATION` and `HOSTED` both on. A hosted Truman has real participants.
  - `pnpm simulation` starts one: it makes a database named after `DATABASE_URL`'s with `_simulation` added, migrates it, and starts the API there on `SIMULATION_PORT` (3200). `pnpm simulation url` prints the database's address, and `pnpm simulation drop` deletes it. Only a database whose name ends in `_simulation` can be dropped.
  - A copy is a whole Truman, and still makes real worlds on the real time. The contract's tests need both kinds on one platform. They'd be real worlds on a server nobody is sent to.
- **A simulated world** is a made world asked for with `simulated: true`. Its row has `simulated` and `clock_at`, its own present (migration 0084). It starts at its opening time and stays there until moved, whatever the real time is, so it's `open` as soon as it's made.
- **It takes no real people.**
  - A join link that names one is refused, 422 `invalid`, and the message says which.
  - An arrival through a link is never placed in one, whatever the link holds.
  - The function that puts a person in a world refuses one.
  - The database refuses it too: a trigger on `world_memberships` (migration 0085). A mistake in the API later can't sit a person beside models.
- **A clock for each request.** The copy's clock (`apps/api/src/commons/world-clock.ts`) answers with a simulated world's time for a request about that world, and with the real time for everything else.
  - The time travels with the request, by Node's `AsyncLocalStorage`. That includes the request a seat's action makes inside the server (ADR 111).
  - So the routes participants use need no change: they already ask the clock. What a seat posts is stamped with its world's time, in the record and on the post.
  - Every commons route that has a world works at that world's time: its state, pausing and closing, seats, and the record.
  - A grant's own expiry stays on the real time. A grant expires for real.
- **Moving it.** `POST /commons/v0/worlds/{id}/clock` with `{ to }`.
  - A world that isn't simulated is refused, 409 `not-simulated`. A time before the world's present is refused, 409 `clock-backwards`.
  - Otherwise the world's time becomes `to`, and everything that came due on the way happens: `catchUp` runs for the world until no beat is left due. Beats are decided oldest first, and each is stamped with the time it was due, not the time moved to. A beat that follows another is found as that one happens.
  - Moving to where the clock already is does nothing more.
  - The catch-up runs as the world itself, with nobody acting (`loadNobodyContext`). A beat that happens once for each participant is never written down for it, or for a seat. A beat that does something to "the participant" has nobody to do it to, and is recorded as not happening, with the reason.
  - The cast does nothing in a world once it has closed, however far its clock is moved.
  - It answers with the world, whose state comes from its own time. It closes when its clock reaches `closesAt`.
- **One thing at a time in a simulated world.** A move, and what a seat does or looks at, each take a turn (`inTurn` in `commons/worlds.ts`). All three decide beats that have come due, since loading a feed does. Two at once could decide a reply before the post it replies to, or each take a beat the other was still deciding for one that got stuck ten minutes ago, since a move can jump hours, and do it twice. A seat's action reads the world's time after its turn comes, so nothing is stamped with a time from before a move it waited for.
- **A beat that waits for a researcher's approval happens as written,** at the time it was due. There's no researcher watching a rehearsal, and one that stopped at every such beat would show nothing. So a Wizard of Oz study rehearses with its drafted lines.
- **A stand-in** is a seat in a simulated world, and is refused anywhere else, in a copy too. For now it's a seat like a resident: the same catalog and the same rules. The record marks it `stand-in`.
- **Changes take a turn too.** Pausing, resuming and closing a simulated world, and making, pausing and removing a seat in one, wait behind whatever is under way, and are made with the world as it is by then. An action that waited is checked against its seat as it is by then.
- **A beat left half decided is decided again at once.** A real world waits ten minutes before taking back a beat that was claimed and never finished, since another request may still be deciding it. In a simulated world nothing else can be, and its clock may never move ten minutes on.
- **Only a copy serves a copy's database.** A server that isn't a simulation copy won't start on a database that holds simulated worlds, since it would read them on the real time.
- **What a copy turns off.**
  - A grant's 600 calls a minute. A simulated line makes far more.
  - The push and live timers. There's nobody to notify, and they run on the real time.
  - Models writing the cast's lines. Christof uses rehearsed and fallback lines, as `pnpm study test` does (ADR 56), unless `SIMULATION_WRITER=true`. So a rehearsal costs nothing on Truman's side by default.

## Alternatives considered

- **An API for each world,** as the scenario harness does. It's proven. But a run of 200 worlds would hold 200 API objects, each with its own state, such as catch-ups under way.
- **One clock for the whole copy.** Nothing new to build. It fails the contract, and worlds would have to run one at a time.
- **Passing each world's time through every function.** No shared clock at all, and it would work on the real server too. It's the largest change, and it puts simulated worlds on the server people are on.
- **Simulated worlds on any Truman, with a setting for each study.** Then the only thing between a model playing a participant and real people would be a row's flag. A separate copy with its own database is a wall.
- **Holding the world's row locked through a whole move,** to keep moves apart. Saving an event takes that row too (ADR 111), so the catch-up would wait on its own lock.
- **Giving stand-ins the parts of a study aimed at one participant** (the flow, per-participant beats, decision points). It needs its own design. Dominic chose the plain seat for now (2026-11-29).

## What it leaves out

- **What a simulated world doesn't rehearse:** consent and the study's flow, beats that happen once for each participant, decision points, questions in the feed, a researcher approving or changing a line, and push. A rehearsal shows the community and the cast, not what the study does to each person.
- **A run that repeats exactly.** Delays are drawn from a world's seed (ADR 59), and the contract has no seed on a world.
- **A move that fails partway.** The clock is moved before the catch-up, so a move answered with a 500 has left the clock where it was sent, with some beats not yet decided. Moving again decides them, except the one in hand when it failed, which is only taken up again once the clock is ten minutes further on.
- **Everything but the database is shared with the Truman it's a copy of:** the storage bucket, mail, and the other settings in `.env`. `pnpm simulation drop` leaves the copy's uploads in the bucket.
- **Speed.** Nobody has measured how long a five-day world takes to move through an hour at a time, for one world or for 200.
- **More than one copy of the API on a simulation database.** The turns in a simulated world are kept in memory, so they hold within one server process. `pnpm simulation` starts one.
- **Code that reads the real time directly.** In a simulated world it would be wrong without failing. What's there today, outside admin routes, scenarios, and tests:
  - `director.ts`, a chat line's arrival time. Chat is on a Live stream site, which can't have worlds made on request, so a simulated world never reaches it. A comment there says what to do if that changes.
  - `participants/enter.ts`. People only, and no person enters a simulated world.
  - `community/live.ts`, the live community's writing jobs. Live communities aren't written for shared worlds (ADR 111).
  - `push.ts` and `live.ts`, the timers a copy doesn't start.
  - `rate-limit.ts`, used for sign-in, entering, and a grant's calls. None applies to a seat in a copy.
  - Columns the database fills in, such as `events.recorded_at`. They say when a row was saved, which is the real time, and nothing shown to members reads them.
- **Simulation on a hosted Truman.** Where that would run is a later question.
- The doors still closed: civic parts and scheduled events.
