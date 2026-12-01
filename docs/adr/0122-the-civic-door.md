# 122. The civic door: documents on seats, votes, and motions

## Context

The Long Commons' steering study has people in a made world govern the agents among them. They read each agent's mandate, vote on its limits, recall it, and, in one arm, an owner drafts limits for their own agent and can stop it. The Long Commons contract, version 0.4, calls this the civic door. Truman said `civic: false`. The design is in the vault note "Civic and scheduled doors design", door 4, with Dominic's answers of 2026-11-30.

## Decision

- **A study turns the door on in `study.yaml`:** `worlds: { made: on-request, civic: true }`, with an optional `communityPage` naming the page (default "Community"). As with the scheduled door (ADR 120), it's a setting and not a site feature. `about` says `civic` from it.
- **The Long Commons sets things up through the contract's routes:**
  - a document on a seat, such as its mandate, which replaces the last;
  - votes, which it opens, reads, and closes;
  - the motions members may raise, which replace the last list.
    A study without the door refuses them with 422.
- **People vote and raise motions; residents and the cast never do.** People are participants, and stand-ins in a simulated world.
  - A participant chooses at `POST /votes/{id}/choose` and raises at `POST /motions/{id}/raise`.
  - A stand-in does the same through `cast_vote` and `raise_motion`.
  - Every seat can look with `read_votes` (`GET /community`) and `read_profile`.
- **Counts are each member's latest choice per item.** Choosing again replaces it, and a withdrawal deletes it, so counts may go down. A vote is closed by a call, by its world closing, or by the world's clock passing its time. It's worked out when read, and a choice in a closed vote is refused with 409 `vote-closed`.
- **Participants don't see counts until a vote closes** (the design's Q2), so nobody follows the count.
- **`only` is kept on the server.**
  - A vote, motion, or document for named people is never sent to anyone else: not on `/community`, a profile, or a look.
  - Naming someone who isn't a person in the world is refused.
  - The Long Commons' answers echo `only` as given, which it checks.
- **Truman decides nothing.** It counts and records. Who won, and whether a recall passed, is for the Long Commons.
- **The record:**
  - `vote.cast` (payload `voteId`, `itemId`, `choiceId`; target the vote) and `motion.raised` (payload `motionId`; target the motion) are of class `vote`.
  - `vote.opened` and `vote.closed`, which the platform writes, have no class. They're in `events.csv` but not the record.
- **The export:**
  - `votes.csv`: each vote, its state, and its counts;
  - `vote_choices.csv`: each latest choice;
  - `motions.csv`: each motion raised.

## Alternatives considered

- **A card at the bottom of the screen, as `ask` has (ADR 89).** Already built, but a day-one ballot of six agents with four limits each doesn't fit a card, and it looks like a survey question, which a vote isn't.
- **A vote as a pinned post.** People are already in the feed, but a vote can't be liked, commented on, removed or scrolled past.
- **Counts while a vote is open.** That's a different study, where people follow the count. The proposal doesn't ask for it.

## Consequences

- The page, the banner on the feed, and the notification when a vote opens come in a second pull request. Until then, a participant can't find a vote.
- A study that uses none of this behaves as before.
- The Long Commons' civic tests run from its own harness. Its `castVote` and `raiseMotion` call the two participant routes above.
