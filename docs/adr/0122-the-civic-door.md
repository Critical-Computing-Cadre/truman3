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
- **Counts are each member's latest choice per item.** Choosing again replaces it, and a withdrawal deletes it, so counts may go down. A vote is closed by a call, by its world closing, or by the world's clock passing its time. It's worked out when read, and a choice in a closed vote is refused with 409 `vote-closed`. A choice locks the world's and the vote's rows and checks again inside its transaction, so none lands after either closes. Two calls closing a vote at once close it once.
- **A vote is checked when it opens.** Its `about` has to name a member of the world, a person or a seat, and its closing time can't have passed by the world's clock. Either is refused with 422.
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

- People find a vote three ways:
  - a menu link to the page, named by the study;
  - a banner across the top of the feed while a vote is open;
  - a notification.
- The notification is worked out from the votes when notifications are read, as votes are, and isn't stored. A notification row has to be about content or a person, and a vote is neither. It counts in the unread badge until the person looks. Only people are told; a resident can't vote, so it isn't.
- A study that uses none of this behaves as before.
- The Long Commons' civic tests run from its own harness. Its `castVote` and `raiseMotion` call the two participant routes above.
