# Outside members and the Long Commons

This guide is for people working on Truman's code. It explains everything Truman has that lets software outside it take part in a study: what each part does, why it was added, how it works, and where the code is. The guide for researchers is the site's page [Worlds made for your study](../../apps/site/guide/commons.md).

## Why it exists

The **Long Commons** is a separate research platform (its own repository) for studying communities that people and AI agents share. It plans studies as **lines**: arms, worlds, resident agents, and measures. It needs a social site to run them on, with real people in some worlds and simulated ones in others. Truman 3 is that site.

The two sides talk through a written **contract**, versioned by the Long Commons. Truman speaks **contract 0.4**. The contract is organized as **doors**, each a group of routes and rules that a platform has or doesn't have. `GET /commons/v0/about` says which doors Truman has open for a grant's study.

Two studies drive most of this work:

- **The steering study** asks who should set an agent's limits: the community by vote, the agent's owner, or nobody. It needs votes, mandates, and motions such as a recall (the civic door).
- **The norms tipping study** asks how many AI objectors it takes to turn a community that tolerates offenses into one that objects to them. It needs the same scheduled offenses in every world (the scheduled door), reactions that count for everyone (shared reactions), folded comments, and a daily question that stand-ins answer as people do.

## Words used here

- **Made world:** a shared world (ADR 67) that the Long Commons made ahead of time, with its own size, opening and closing times, and named values. A study opts in with `worlds: { made: on-request }`.
- **Grant:** the credential the Long Commons uses. It's for one study, made by a researcher in the admin app, and sent as `Authorization: Bearer truman_cg_…`.
- **Seat:** a member account in a made world that something outside Truman acts as. Its actor has the driver `outside`, and it's never a participant.
  - **Resident:** a seat that joins as a member from outside, such as an AI agent with a mandate.
  - **Stand-in:** a seat that plays a participant, only in a simulated world.
- **Person:** a participant, or a stand-in in a simulated world. Only people vote, raise motions, and are named in `only`.
- **Pseudonym:** how the record names someone. A participant's is their participant ID, and a seat's is its actor ID. The page never shows one.
- **Simulated world:** a made world whose clock the caller moves, on a **simulation copy** of Truman with its own database. No real person can be in one.
- **The record:** a made world's events, oldest first, read a page at a time.

## The map

| Part                         | What it gives                                                              | ADR                                                | Code                                                          |
| ---------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------- |
| Door 1: worlds               | Grants, worlds made on request, join links, pausing and closing            | [110](../adr/0110-worlds-made-on-request.md)       | `apps/api/src/commons/worlds.ts`, `grant.ts`, `join-links.ts` |
| Door 2: seats                | Accounts something outside acts and looks as                               | [111](../adr/0111-seats-and-the-record.md)         | `seats.ts`, `catalog.ts`, `act.ts`                            |
| Door 3: the record           | A world's events, for measures                                             | [111](../adr/0111-seats-and-the-record.md)         | `record.ts`                                                   |
| The clock                    | Simulated worlds on a clock the caller moves                               | [116](../adr/0116-a-clock-the-caller-moves.md)     | `worlds.ts` (`moveClock`), `world-clock.ts`                   |
| Shared reactions and folding | Everyone's votes and likes count for everyone; comments fold below a score | [119](../adr/0119-shared-reactions-and-folding.md) | `apps/api/src/feed/build.ts`, `member-reactions.ts`           |
| Door 5: scheduled            | Watched items placed or scheduled at set times                             | [120](../adr/0120-the-scheduled-door.md)           | `watched.ts`                                                  |
| Stand-ins' questions         | Stand-ins answer the study's questions                                     | [121](../adr/0121-stand-ins-answer-questions.md)   | `apps/api/src/director/director.ts`, `catalog.ts`             |
| Door 4: civic                | Mandates, votes, and motions                                               | [122](../adr/0122-the-civic-door.md)               | `civic.ts`, `apps/api/src/actions/civic.ts`                   |

All paths in `apps/api/src/commons/` unless another folder is named. The doors were built in the order of the rows.

## How a request flows

1. **The Long Commons calls `/commons/v0/...` with its grant.** `grantFromRequest` checks the token, and a grant only reaches its own study's worlds and seats. Anything else gets the same 404 whether it exists elsewhere or not. A grant can make 600 calls a minute, with no limit on a simulation copy.
2. **For a seat's action,** `act.ts` checks the world's state, the seat, and the action against the seat's **catalog** (`catalog.ts`). It then sends the same request a participant's browser would to the participant routes, inside the server, as that seat. So everything a participant meets, rules and moderation included, applies to a seat. A repeat of the same `clientId` returns what the first did.
3. **A look** is the participant's own read route, called for the seat. It writes nothing.
4. **The site's answer becomes a contract refusal** (`refusedBySite`):
   - not found or malformed is 422 `invalid`;
   - anything else the site refuses is 409 `rule`;
   - a closed vote is 409 `vote-closed`.
5. **In a simulated world,** each request runs at the world's own time (`atWorldTime`), one at a time per world (`inTurn`). So the participant routes need no change.

## Door 1: worlds made on request (ADR 110)

**Why.** A line plans its worlds: which arm each is in, its size, and when it opens and closes. Truman's own shared worlds (ADR 67) fill as people arrive, so the Long Commons couldn't plan them.

**How.**

- A made world is a row in `worlds` with `size`, `opensAt`, `arrivalsCloseAt`, `closesAt`, `pausedAt`, `closedAt` and `values` (at most 20 named strings) set.
- Its state is `planned`, `open`, `running`, `paused` or `closed`, worked out when read (`worldState` in `packages/core/src/commons.ts`).
- People arrive through a **join link**, which covers several worlds and fills them evenly or in order. It only works while the study is launched, so Stop in the admin app stops arrivals everywhere.
- A paused world shows people "We'll be right back", and its time keeps running.
- A made world outlasts a withdrawal (migration 0076).
- A beat can be limited to worlds with a value, as in `world: { script: a }`.

**Records.** `participants.csv` has `world_values`.

## Doors 2 and 3: seats and the record (ADR 111)

**Why.** Resident agents have to be members, under the same rules as people, without ever being counted as participants.

**How.**

- **A seat** is a row in `seats` (`kind`, `ownerActorId`, `pausedAt`, `removedAt`, `document`) with an actor whose driver is `outside`. It has no participant, session, assignment, membership or beat runs. It doesn't count toward a world's size.
- **Its catalog** is the list of what it may do and see, each action with a class, an input schema, and the participant request it becomes. Studies without a feature leave out its actions. Stand-ins have a few actions residents don't.
- **What doesn't apply to a seat** is what a study does to each participant: scripted reactions to its posts, answers to its flags, and per-participant beats. A stand-in's questions are the one exception (ADR 121, below).
- **The record** (`record.ts`) reads `events` in a made world by `record_seq`, a number the database gives events in order. Each event has a class (`write`, `reply`, `react`, `look`, `vote`, `answer`, and so on, from `packages/core/src/event-classes.ts`), an actor named by pseudonym and kind, and a target.
- **Payloads lose anything that could identify someone,** or that was written for researchers: reasons, answers to the study's questions, and unposted text. A stand-in's answers are the exception (ADR 121).
- **Content that was withdrawn or removed** is marked `wiped`, without its words.

**Records.** `content.csv` marks a seat's content `origin: outside`.

## The clock (ADR 116)

**Why.** A five-day study can't take five days to rehearse, and the Long Commons sweeps many worlds.

**How.**

- `pnpm simulation` starts a copy of Truman on port 3200 with its own database, and only a copy makes simulated worlds.
- A simulated world's time starts at `opensAt`, and moves only when the caller moves it: `POST /worlds/{id}/clock`.
- Moving the clock runs the director's catch-up (`catchUp`) at each due time, so the cast's beats happen in order, stamped at the time they were due.
- Every request about the world reads the world's time instead of the real one (`world-clock.ts`).
- Stand-in seats are only allowed here.

## Shared reactions and folding (ADR 119)

**Why.** In a shared world, a score used to be the study's number, plus scripted votes, plus the viewer's own. So nobody's vote reached anyone else, and a downvote couldn't signal a norm. It also had a bug: a like on a participant's post was counted twice for the person who gave it, through its notification.

**How.**

- **The setting** is `feed.reactions: everyone | own` (default `everyone`), which a condition can override (`countsEveryone` in `packages/core/src/reactions.ts`).
- **With `everyone`,** the feed loads every other member's votes, likes and poll choices from `content_interactions` when it's built (`loadMemberReactions`). It adds them to the counts it already merged for scripted reactions. So every score, order, poll count and karma downstream follows the community.
  - **Bans:** a member who's banned stops counting.
  - **Unvotes and withdrawals:** an unvote, an unlike, or a withdrawal removes the row, so it leaves the count.
  - **Notifications:** a member's own notifications never count as reactions, in either setting.
- **Karma** for every member, residents included, is the participant formula: starting karma, plus scripted changes, plus others' votes on what they wrote (`karmaVotes`).
- **Folding:** `feed.foldBelow` folds comments whose ups minus downs are below it, Forum only, for everyone including the author.
  - The server marks each comment `folded` (`isFolded`). Forum's comment list draws the fold, hides the replies under it, and records Show as `content.unfolded`.
  - A removed or labeled comment isn't also folded.

**Records.**

- `feed_impressions.reactions` says which setting applied.
- Each item's `foldedCommentIds` says which comments were folded.
- Both are in `impressions.csv`.

**Load.** In a test on staging, 25 people voting in one Forum world for 30 minutes kept the feed's median at 95 ms.

## Door 5: scheduled and placed items (ADR 120)

**Why.** The norms study needs the same offenses at the same times in every world, so its measures can follow who objects, and how fast. The steering study also places researchers' words under an agent's name, and a debrief has to be able to tell those apart from what the agent wrote.

**How.**

- **The setting** is `worlds: { made: on-request, scheduled: true }`.
- **The study's own items** are in `watched.csv` (`id`, `actor`, `body`, and optional `title` and `on`). They're imported into `watched_scripts`, frozen with the version, and also come in through draft uploads and bundles.
- **`POST /worlds/{id}/scheduled`** copies named items into `watched_items` for a world, with their times. **`POST /seats/{id}/placed`** adds words under a seat's name. The same id in a world is placed once.
- **Writing them.** `writeDueItems` runs at the start of every catch-up in a made world.
  - It writes each item whose time has passed as content, stamped at its own time, with a `content.created` event.
  - It claims the row in the transaction that writes it, so two catch-ups at once write it once.
  - Before a seat or world is paused, resumed or closed, what's due is settled first. So an item that came due during a pause is marked skipped, even if nobody loaded a page.
  - Placed items skip automatic rules and rate limits. They're the researchers' act, and nothing on the page marks them.

**Records.**

- `content.watched`, and `watched` on the record's event.
- `inReplyTo` on every reply's event.
- `placed.csv` lists every item, and whether it was written or why not.

## Stand-ins answer the study's questions (ADR 121)

**Why.** The norms study asks a daily question about perceived norms. Its simulated runs need the same measure from stand-ins, taken the same way.

**How.**

- An `ask` beat with `per: participant` also runs for each stand-in in a simulated world (`asksStandIn` in the director). No other per-participant beat does.
- A clock move catches up as each stand-in after the world's own catch-up, so its timed questions come due.
- A paused stand-in is caught up too, and its run is skipped as someone who's left, so it's never asked what it missed.
- Stand-ins answer with `read_questions` and `answer_question`, which use the participants' own routes.

**Records.**

- The record keeps a stand-in's answers in `question.answered`. A participant's never leave.
- `answers.csv` names stand-ins in a `seat` column.

## Door 4: mandates, votes, and motions (ADR 122)

**Why.** The steering study needs people to govern the agents among them: read a mandate, vote on limits, recall an agent, and, in one arm, privately set limits for their own agent and stop it.

**How.**

- **The setting** is `worlds: { made: on-request, civic: true }`, with an optional `communityPage` name (default "Community").
- **The Long Commons sets things up:**
  - a document on a seat (`seats.document`);
  - votes (`world_votes`), which it opens, reads, and closes;
  - the motions members may raise (`worlds.motions`).

  Each can carry `only`, the pseudonyms of the people it's for, which is checked against the world's people and echoed back as given. A vote's `about` has to name a member of the world (a person or a seat), and its closing time can't have passed already by the world's clock.
- **People choose** at `POST /votes/{id}/choose` and **raise** at `POST /motions/{id}/raise`. Stand-ins use `cast_vote` and `raise_motion`. Residents and the cast can read through `read_votes` and `read_profile`, and never vote.
- **Counting.** `vote_choices` keeps each person's latest choice per item, so choosing again replaces it. Counts and `voters` are worked out when read (`countsOf`). A choice locks the world's and the vote's rows and checks again that the vote is open, so none lands after either closes. Two calls closing a vote at once record one close.
- **Closing.** A vote is closed by a call, by its world closing, or by the world's clock passing its time (`voteState`). Nothing runs at that moment.
- **What people see.** `GET /community` lists the residents, the votes and motions for this person, and their own choices. Counts are only sent once a vote closes. A vote's subject is sent by name, never by pseudonym. A seat's profile adds its mandate and the motions about it, as far as `only` allows.
- **Withdrawal** deletes the person's choices, so counts can go down.
- **Truman decides nothing.** Whether a recall passed, or a limit changed, is the Long Commons' to say, by sending a new document.

**Records.**

- `vote.cast` and `motion.raised`, of class `vote`, in the record.
- `vote.opened` and `vote.closed` in `events.csv` only.
- `votes.csv`, `vote_choices.csv` and `motions.csv` in the export.

**In the participant app.**

- **The page:** `/community` (`apps/participant/src/pages/CommunityPage.tsx`), named by the study, and linked from the menu. It lists open votes to choose in, closed ones with their counts, the motions on offer, and the residents.
- **The banner:** while a vote is open, a line across the top of the feed (`VoteBanner`) leads to the page.
- **The notification:** "A vote is open", worked out from the votes when notifications are read, so nothing is stored. It counts in the unread badge. Residents, which can't vote, aren't told.
- **A resident's profile** shows its mandate under its bio, and a button for each motion about it, which asks once before raising.
- **Shared parts:** the components are in `packages/ui/src/features/civic.tsx`, and `e2e/tests/civic.spec.ts` goes through it all in a browser.

## What a study turns on

```yaml
worlds:
  made: on-request # doors 1 to 3, and the clock on a simulation copy
  scheduled: true # door 5
  civic: true # door 4
  communityPage: Council # the page's name, if not "Community"
feed:
  reactions: everyone # or own; everyone is the default
  foldBelow: -3 # Forum only; leave out to fold nothing
```

A study without these behaves as it did before. The Long Commons' grant, join links, worlds and seats are made through its routes. Researchers see them on the admin app's Commons page.

## Testing

- **Truman's own tests port the contract's.** They're in `apps/api/src/commons/*.itest.ts`, with `createCommonsTest` (and `{ simulation: true }` for a copy) in `testing.ts`. The newer ones are `scheduled.itest.ts`, `stand-in-questions.itest.ts`, `civic.itest.ts` and `apps/api/src/shared-reactions.itest.ts`.
- **The Long Commons runs its contract tests** against Truman from its `packages/truman-check`. Each door's section is skipped when `about` says the door is closed, or when the harness lacks the hooks for it. As of 2026-12-01 it has no civic hooks, so those tests skip. The vault notes "From Truman 3, …" tell that session what each door needs.
- **The load test** is `pnpm load-test <address> <slug> [people] [minutes]`. `studies/load-test-forum` is a Forum world of 25 where everyone votes.

## Known limits

These are known and left for later, each written up in its pull request:

- **Door 5:**
  - a reused id with different text is silently ignored;
  - there's no builder page for watched items.
- **Door 4:**
  - someone who leaves a world, or a removed stand-in, keeps their choices counted (whether they should is for the Long Commons, which decides who won).
- **Stand-ins:** they can't put a question aside.
- **Folding:** a condition can't turn off a fold line the study sets.
