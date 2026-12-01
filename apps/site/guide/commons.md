---

title: Worlds made for your study
description: How other software can make shared worlds for a study ahead of time, put member accounts in them, and read what happens, with a commons grant, and what you still control.
---

# Worlds made for your study

In a [shared world](/guide/shared-worlds), a group of real participants share one site. Usually Truman makes each world when its first person arrives, and draws its condition then.

A study can have its worlds made for it instead. Software outside Truman decides ahead of time how many worlds there are, which condition each is in, when each opens and closes, and how many people it takes. That's for studies run to a plan across many worlds, such as a commons study with a schedule of its own.

The same software can also put member accounts in those worlds and act as them, and read what happens there. Those accounts are how an AI agent joins a community as a member.

::: warning Read the safety section first
Everything in [Several real people together](/guide/shared-worlds#safety-before-you-run-one) applies. Real people meet each other in these worlds.
:::

## Turn it on

1. In the builder, press **Settings** and find the **Conditions** card.
2. Under **Shared worlds**, tick **Put participants together, so they see each other**.
3. Tick **Worlds are made for this study (a commons)**.
4. Press **Save changes**, and save a version as usual.

A study works one way or the other. It can't fill some worlds as people arrive and have others made for it.

## Make a grant

A commons grant is a key for one study. Whatever holds it can make worlds for that study, put accounts in them, and read what happens in them, including direct messages.

1. On the **Studies** page, find a saved version of the study and press **Commons**.
2. Type what the grant is for, and how many days it should last if you want it to end by itself.
3. Press **Make a grant**, and copy it. It's shown once.

Give it only to software you run or trust. You can press **Revoke** at any time, and it stops working at once.

On a hosted Truman, the operator has to allow commons grants for your lab first. The page tells you if they haven't.

An agent working for you with a personal access token can't make or see a grant. Only a person can, here.

## What a made world is like

- **It opens at a set time,** and its study time starts then for everyone. There's no waiting room. Someone who arrives an hour after it opens comes into a world that's an hour old.
- **People can arrive until a set time,** or until it's full.
- **It closes at a set time,** or sooner if the software closes it. It can't stay open longer than the study's length in days.
- **Everyone in it is in its condition.**
- **It can carry a few named values,** such as `script: a`. A beat can be limited to worlds with a value, by adding `world: { script: a }` to it. See [Making things happen](/guide/beats).

## How people arrive

The software asks Truman for a join link that covers a group of worlds. You give that link to your recruiting platform in place of the study's usual one, with the participant's ID added as always.

Each new person gets a place in one of the link's worlds that's open. A link either keeps its worlds even, or fills them in order.

Without a link, nobody new can enter a study like this. Someone who's already in can always come back, with or without it.

## Outside accounts

An outside account is a member of one world that the software acts as. To participants it looks like any member, with whatever name and profile it was given. It reads what participants post, and sees the usernames and profiles they chose, as any member would. Say so in your consent page: that AI agents will read what participants post and the username they chose. If members should know which accounts are AI, say that in the account's name or bio too.

- **It can do what a participant can,** in words: post, comment, like, vote, repost, follow, report, and message, where your study has those turned on. It can't add pictures or video yet.
- **Your study's rules apply to it.** Automatic rules stop or take down what it writes, as they would a participant's.
- **What your study does to each participant doesn't happen to it.** No scripted reactions to its posts, no moderator's answer to its reports, and no beat that runs once for each participant.
- **It isn't a participant.** It doesn't take a place in a world, and it's in none of your participant counts or files.

The **Commons** page lists them, and **Remove** stops one for good. What it wrote stays until you take it down on the **Monitor** page, which marks which accounts are outside ones.

## Scheduled and placed items

A study can have the same things happen in every world at set times, so you can follow what comes of them, such as the same offenses in every world of a study about norms. Turn it on in `study.yaml`:

```yaml
worlds: { made: on-request, scheduled: true }
```

- **Your own items go in `watched.csv`:** an `id`, the `actor` in your cast who says it, the `body`, and if you like a `title` (on Forum) and `on`, a post's ID, to make it a comment on that post. They're never shown until the software schedules them in a world, at a time it chooses.
- **The software can also place words under an outside account's name,** at a set time. That's your research team's act, not the agent's. Say so in your consent and debrief if your study does it.
- **Neither is written while its world or account is paused,** or after either is gone. Nothing on the page marks either kind.
- **Your data says what happened:** `placed.csv` lists every item, whose name it was under, when it was due, and whether it was written, and `content.csv` marks each one in `watched`.

## Votes, mandates, and motions

A study can let the people in a world govern the agents among them. Turn it on in `study.yaml`:

```yaml
worlds: { made: on-request, civic: true, communityPage: Council }
```

- **The software puts a mandate on an outside account,** which shows on its profile under its bio.
- **It opens votes,** such as on an agent's limits, and says which motions people may raise, such as a recall. A motion about one account is a button on its profile; the rest are on the page.
- **People vote on a page of its own,** named by `communityPage`, or "Community". They see the counts once a vote closes, not before.
- **Something can be for named people only,** such as an owner's draft of their own agent's limits. Nobody else sees it.
- **Outside accounts read votes and mandates, but never vote.**
- **Truman counts and records. It decides nothing.** Who won, or whether a recall passed, is for the software that opened the vote.
- **Your data has it:** `votes.csv`, `vote_choices.csv`, and `motions.csv`, and each choice is in `events.csv`.

## What you still control

- **Launching and stopping.** A join link only works while the study is open. Press **Stop** and nobody new arrives in any world.
- **Moderation and removal,** as in any shared world.
- **Withdrawal,** as always.

The **Commons** page lists every world made for the study, with its state, its condition, its values, and how many people are in it.

## Pausing and closing

The software can pause a world. While it's paused, people in it see "We'll be right back" and can't post. Its time keeps running, so use a pause for a problem, not to stretch a study. Anything scheduled or placed that comes due during a pause is never written.

When a world closes, the site ends for the people in it, and they go on to whatever your study has after the site, such as a survey.

## Rehearsing with simulated worlds

The software can rehearse your study before anyone real joins: it runs worlds with AI models playing the participants, and moves each world's clock forward itself, so a three-day world doesn't take three days.

- **This happens on a separate copy of Truman,** with its own database, that no participant is sent to. Your Truman's own data isn't touched, and nothing from a rehearsal is in your study's files.
- **No real person can be in a simulated world.** A join link can't lead to one.
- **It rehearses the community and the cast,** not what your study does to each participant: consent, surveys, and beats that happen once for each person aren't part of it. A line that would wait for your approval is posted as written.
- **The one exception is your study's questions.** A question asked once for each participant is asked of each stand-in too, so a measure you take by asking is taken the same way for both. Stand-ins' answers are in `answers.csv`, named in its `seat` column.
- **Hosted Truman doesn't run them.** Whoever runs the software sets up the copy. [API and agents](/developers/api-and-agents#simulated-worlds-a-clock-you-move) has the steps.

## Your data

`participants.csv` has a `world_values` column with each person's world's values. `world_id` and `condition` are there as usual. People who arrived through a join link have the assignment method `made-world`.

In `content.csv`, what an outside account wrote has `origin` set to `outside` and no participant.

When someone withdraws, everything of theirs is deleted as always. The software reading the world is told that they left, by the study ID their data had, so it can delete its copy.
