# 110. Worlds made on request, and the commons grant

## Context

A shared world is made when its first person arrives, and its condition is drawn then (ADR 67). That suits a study Truman runs by itself. It doesn't suit a study run to a plan across many worlds, where something outside Truman decides ahead of time how many worlds there are, which condition each is in, and when each opens and closes.

The first such thing is the Long Commons, a separate project that runs lines of community worlds on a platform and puts agents in them as members. It describes what it needs from a platform as six "doors". This is the first: worlds on request. Seats (accounts acted from outside) and the record (a world's events, read from outside) are the next two, and come with ADR 111.

A researcher's agent already works in Truman through a personal access token (ADR 64). Those tokens are refused anything that reaches participants. Making a world that real people will arrive in reaches participants.

## Decision

- **A new credential, the commons grant.**
  - It's for one study. A researcher on the study's team makes it on the study's **Commons** page in the admin app, and can revoke it there.
  - It starts with `truman_cg_`, is shown once, and only its hash is kept (`commons_grants`). It lasts until it's revoked, unless the researcher gives it a number of days.
  - It's a different kind of thing from a personal access token. Neither works as the other, and a personal access token can't make, list, or revoke a grant.
  - On a hosted Truman (ADR 70), a lab can't make one until an operator turns it on for that lab (`limits.commons`), and turning it off stops the grants the lab has. A Truman that isn't hosted has no such switch.
- **Routes under `/commons/v0`,** each needing `Authorization: Bearer <grant>`:
  - `GET /about`: which contract this follows, and which doors are open.
  - `POST /worlds`, `GET /worlds/{id}`, and `POST /worlds/{id}/pause`, `/resume`, `/close`.
  - `POST /join-links`.
  - A refusal is `{ error, message }` with a code from a fixed list. No grant is 401 `no-grant`. A world that isn't in the grant's study is 404 `not-found`, in the same words whether or not it exists, so a caller can't find out what other studies have. Asking for a world from another study's version is 403 `wrong-study`. Input that doesn't fit is 422 `invalid`. (Until ADR 111's pull request, the first of these was 403 `wrong-study`. The Long Commons contract settled on 404.)
  - Each grant may make 600 calls a minute, and is answered 429 `too-many-calls` past that. Each copy of the API counts for itself, as the other rate limits do.
  - The shapes are copied from the Long Commons platform contract into `packages/core/src/commons.ts`. That contract will have a test suite any platform can run against itself. When it exists, it gets run against Truman.
- **A study says its worlds are made for it:** `worlds: { made: on-request }` in `study.yaml`, in place of `size` and `waitMinutes`. A study has one or the other. What validation asks of shared worlds, it asks of these.
- **A made world is a shared world** with more on its row: its size, when it opens, when arrivals close, when it closes, whether it's paused, and a few named values.
  - Its state is worked out from those and the clock: planned, open, running, paused, or closed.
  - **Its study time starts when it opens,** for everyone. There's no waiting room. Someone arriving late in the arrival window comes into a world under way, and has less time in it.
  - **It can't run longer than the study's `length.days`.** It can close sooner.
  - **Pausing stops every participant in it from changing anything,** and they see a short note. Its time keeps running, so scripted posts still come due. It's for stopping a problem.
  - **Closing ends the site** for the people in it, the way the study's days running out does. They go on to what the flow has next.
  - **Simulated worlds are refused.** Those need a clock the caller moves, which is a later door.
- **People arrive through a join link,** which covers a group of worlds and fills them evenly or in order.
  - A new person gets a place in a world that's open, with that world's condition and version. Their assignment is recorded with the method `made-world`, and the share of the link's worlds in that condition as its probability.
  - Two people arriving at once can't take the same last place: the link's worlds are locked while one is chosen.
  - Without a link, a study like this takes nobody new. Someone already in can always come back.
- **Launching stays the researcher's.** A join link only works while the study is launched, so Stop in the admin app stops arrivals to every world. Hosted limits on new participants apply as always.
- **Named values** are a small map of strings on the world, at most 20. A beat can be limited to worlds where they match (`world: { script: a }`), beside `conditions`. They're in `participants.csv` as `world_values`.
- **A made world outlasts a withdrawal.** The last person out of a shared world deletes it (ADR 68). A made world stays, with what was theirs removed, for whoever arrives next (migration 0076).
- **A study without `made: on-request` behaves as before.** Its worlds have none of the new columns set, so the check for a paused or closed world, which runs before anything that changes a site, never stops anyone in it.

## Alternatives considered

- **Letting personal access tokens do this.** One kind of credential is simpler. But ADR 64's line is that a token can't reach participants, and a researcher should be able to hand an agent a token without wondering what it can do to people in a study.
- **A waiting room, as in ADR 67.** Everyone would start together. But an arrival window can be hours long, and nobody waits hours. A world that's already going when someone arrives is also closer to joining a real community.
- **Stopping a world's clock while it's paused.** Then a pause wouldn't cost study time. But due times are written down in several places when things are scheduled, and moving them all is a lot of machinery for something meant to be rare and short.
- **Building the contract's repository first,** and Truman's routes against its test suite. Nothing would be guessed. But the contract would be fixed before any real platform had pushed back on it, and this work already found a place to change it: an unknown world and another study's world have to get the same answer.
- **Letting a study mix both kinds of world.** More designs would be possible, but entry would need a rule for which kind a new person gets, and nothing needs it yet.

## What it leaves out

- Seats and the record (ADR 111).
- Pages that read a world's values. Beats can; pages can't yet.
- A check against the contract's own suite, which doesn't exist yet.
- Whether a shared world holds up for several days with a dozen people. The load test was 50 people for 30 minutes (ADR 68).
- How reminders (ADR 90) behave in a made world.
