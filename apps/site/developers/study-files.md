---

title: Studies as files
description: The study folder format, and the pnpm study commands that check, test, import, launch, and export a study.
---

# Studies as files

A study can be a folder of CSV and YAML files. That means you can keep it in git, review it in a pull request, and check it from the command line, the same way you'd treat code. The builder in the admin app produces the same thing, and both paths go through the same checks in `packages/core/src/study/validate.ts`.

This page covers what goes in a folder, the `pnpm study` commands that work on one, and how to get an example study running on your own computer.

## What's in a folder

Three files are always needed. The rest are there when a study uses them.

| File             | What it holds                                                                                                   | Needed                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `study.yaml`     | Settings: the site's name, how long it runs, conditions, the template, and the steps a participant goes through | Yes                        |
| `actors.csv`     | The cast. Each row needs a `username` and a `name`                                                              | Yes                        |
| `posts.csv`      | Posts. Each row needs an `id`, an `actor`, and a `time`                                                         | Yes                        |
| `comments.csv`   | Comments. Each row needs an `id`, `body`, `actor`, `postID`, and `time`                                         | No                         |
| `reactions.csv`  | Scripted likes and replies to what the participant posts                                                        | No                         |
| `beats.yaml`     | What the cast does in response to each participant                                                              | No                         |
| `scenarios.yaml` | Tests: made-up participants who act at set times, with what should be true                                      | No                         |
| `personas.yaml`  | Participants a model plays, for piloting                                                                        | No                         |
| `pages/`         | Markdown pages, such as `pages/consent.md`                                                                      | If `study.yaml` names them |
| `media/`         | Pictures, in `media/posts`, `media/actors`, and `media/spaces`                                                  | If rows name them          |

Features that need a sheet of their own have one, such as `spaces.csv`, `labels.csv`, `removals.csv`, and `auto-rules.csv`. The column lists for every sheet are at the top of `packages/study-files/src/load.ts`.

Two conventions run through all the sheets.

Times are hours and minutes from when a participant starts. `0:03` is three minutes in. A negative time is before they arrived, so `-40:00` is a post that's already forty hours old when they first open the feed.

Any row can have a `condition` column, to limit it to some conditions.

## A small example

The quickest way to get a feel for the format is to read a real one. This is `studies/starters/classic/study.yaml`, the sample content for the Classic template:

```yaml
schemaVersion: 1
slug: classic-starter
title: Classic sample
site: { name: Commons }
length: { days: 2 }
entry: { idParam: PROLIFIC_PID, idLabel: Prolific ID, source: prolific }
conditions:
  assignment: { method: uniform }
  arms: [{ key: control }]
platform: { style: mixed, template: classic }
likes: { posts: [3, 8, 12, 25, 40], comments: [0, 1, 2, 4] }
flow:
  - { step: consent, page: pages/consent.md }
  - { step: account }
  - { step: feed }
  - { step: exit }
```

A few of these are worth pointing out. `slug` is the study's address: participants join at `/join/<slug>`. `entry.idParam` is the query parameter that carries the recruitment ID. `flow` is the steps in order. `length.days` can be part of a day, and up to 365. `platform.template` is the kind of site, and `platform` can also carry `theme` (`light`, `dark`, or `device`) and `accent`, the site's main color as `#rrggbb`, for a study that doesn't want the color its kind comes with.

Here are the first rows of its `posts.csv`:

```csv
id,actor,time,body,picture,likes
c1,maya_r,-76:10,Farmers market haul. I went for eggs and came back with five kinds of apples and no eggs.,market-apples.jpg,47
c2,dev_m,-73:30,First loaf from the new starter!! Crust came out way better than I expected. Crumb is a little tight but I'm not telling the bread that.,first-loaf.jpg,31
```

A post can have a video in place of pictures. Add a `video` column naming an MP4 in `media/posts`, and optionally a `poster` column naming a picture to show before it plays. The video has to be H.264, up to 10 minutes and 200 MB. `pnpm study import` checks it as it stores it. A `captions` column names a WebVTT (`.vtt`) file in `media/posts`.

On the Live stream kind, a post with a video is a stream when it has a `streamVisit` ([ADR 112](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0112-a-live-stream-kind-of-site.md)). Its video can then be up to 60 minutes and 1 GB, and it needs a `title`:

| Column                                 | What it is                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `streamVisit`                          | Which of a participant's visits it's on, from 1                                                     |
| `streamMinutesIn`                      | How many minutes in it is when they arrive. Negative means it starts that long after. 0 if left out |
| `streamViewersFrom`, `streamViewersTo` | How many it says are watching as it starts and as it ends. Leave the second out to hold steady      |
| `streamCategory`                       | What it's filed under, such as "Just chatting"                                                      |

A stream's scripted chat goes in `chat.csv` ([ADR 113](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0113-chat-beside-a-stream.md)):

| Column               | What it is                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `stream`             | The stream it's in, by that post's `id`                                                                        |
| `actor`              | Who says it, by username                                                                                       |
| `seconds`            | How far into the stream, as a number or `m:ss`                                                                 |
| `text`               | What they say, up to 500 characters                                                                            |
| `id`                 | Optional. A name for the line, for something to point at it later                                              |
| `removed_at`         | Optional. When a moderator takes the line down, as a number of seconds or `m:ss`. It can't be before `seconds` |
| `condition`, `class` | Optional, as on any sheet                                                                                      |

A stream can have up to 5,000 lines.

`visitGapMinutes` in `study.yaml` is how long someone can be away before coming back is a new visit. It's 30 unless set.

On the Video platform kind, pre-roll ads go in `study.yaml`, with their videos in `media/posts`. A `preroll` column in `posts.csv` can say `always` or `never` for one video:

```yaml
platform:
  template: videoPlatform
  prerolls:
    every: 2 # an ad before every 2nd video; 0 for none
    skipAfter: 5 # seconds, or never
    ads:
      - id: coffee
        video: ad-coffee.mp4
        advertiser: Hollowbean Coffee
        label: Ad
        link: https://example.com/hollowbean
        conditions: [] # empty for every condition
```

A condition can set `prerollEvery` and `prerollSkipAfter` under its own `platform`.

And its `comments.csv`:

```csv
id,postID,actor,time,body,likes
k1,c1,lina_k,-75:40,the red ones on the left are from the stand by the bakery right? so good,2
```

`beats.yaml` can also ask for a community that's written while the study runs (ADR 102). The Written posts page in the builder writes this for you:

```yaml
community:
  live: true
  hold: false # true makes each day wait for a researcher's approval
  about: Neighbors in a small town, swapping news and recipes.
  topics: [the farmers market, road work]
  postsPerDay: 6
  repliesPerPost: 3
  daysBefore: 2
  daysDuring: 7
  cast: [] # everyone
  neverSay: []
  conditions: { mode: same } # or { mode: each, about: { calm: ..., heated: ... } }
  own: false # true gives each participant their own from their second day (ADR 103)
  capUsd: 0.5 # the most one participant's own community can cost
```

It spends from `live.budgetUsd`, and stops with the study's pause switch.

Beats look a little different, since they describe something happening. This one is from `studies/examples/bystander/beats.yaml`:

```yaml
beats:
  - id: jake-mocks
    note: A few minutes in, Jake mocks Maya's painting.
    when: { time: "0:03" }
    do:
      action: comment
      actor: jake
      on: { post: maya-art }
      text: lol my little brother paints better than this
```

[Making things happen](/guide/beats) explains beats for researchers. The full format is in [docs/guides/writing-beats.md](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/guides/writing-beats.md).

## The commands

Everything you do with a study folder goes through `pnpm study`. All of these run from the repo's root, and they're defined in `apps/cli/src/main.ts`.

| Command                                                            | What it does                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm study validate <folder>`                                     | Checks a folder and prints errors and warnings. Needs no database                                                                 |
| `pnpm study test <folder>`                                         | Runs its `scenarios.yaml`                                                                                                         |
| `pnpm study simulate <folder> [n]`                                 | Sends `n` random simulated participants through it, and reports how often each beat happened in each condition. 50 unless you say |
| `pnpm study import <folder>`                                       | Saves it as a frozen version, and uploads its pictures                                                                            |
| `pnpm study launch <slug> [version]`                               | Opens a version to new participants. The latest unless you say                                                                    |
| `pnpm study stop <slug>`                                           | Closes the study to new participants. People already in it can come back                                                          |
| `pnpm study export <slug> <folder>`                                | Writes the data as CSVs with a `codebook.md`                                                                                      |
| `pnpm study bundle <slug> <folder> [version]`                      | Writes a saved version as a replication bundle: the study as it ran, with its pictures and checksums. Zip the folder to share it  |
| `pnpm study withdraw <slug> <recruitment ID> <your name> [reason]` | Deletes one participant's data, and records that it was deleted                                                                   |
| `pnpm study convert <old Truman repo> <new folder> <slug>`         | Turns an older Truman study into a folder                                                                                         |
| `pnpm study add-pack <folder> [name] [description]`                | Offers the folder's content as a pack that new studies on this server can start from                                              |

Some notes on these:

- `test` and `simulate` run in a database made for the run and dropped afterward, so nothing real is touched. They need the Docker services running. Neither uses a model, so they cost nothing.
- `simulate` prints a seed. Pass it back with `--seed N` to repeat a run exactly.
- `simulate --personas a,b --budget USD` has a model play personas from `personas.yaml`. It needs `ANTHROPIC_API_KEY` in `.env`.
- `export` leaves out recruitment IDs unless you add `--include-recruitment-ids`. It also takes `--min-dwell-ms N` and `--max-dwell-ms N`.
- `convert` writes a `study.yaml` that's a starting point. You still have to make the design decisions it marks, then run `validate`.

::: warning Check which database you're pointed at
`import`, `add-pack`, `launch`, `stop`, `export`, and `withdraw` work on the database in `DATABASE_URL`, from `.env`.
:::

## Importing an example study

The repo has five reference studies in `studies/examples`, and each one shows off a different part of the format:

| Folder           | What it shows                                                                      |
| ---------------- | ---------------------------------------------------------------------------------- |
| `eatsnap`        | The classic study, converted from an older Truman. See [EatSnap](/studies/eatsnap) |
| `bystander`      | Beats, scenarios, and personas                                                     |
| `flag-source`    | Moderation notices, and who flagged a post                                         |
| `vaccine-frames` | Profile pictures that change by condition                                          |
| `town-talk`      | A shared world, where participants see each other                                  |

Let's bring one in. With the local setup from [Run your own Truman](/developers/run-your-own) running:

```
pnpm study validate studies/examples/bystander
pnpm study test studies/examples/bystander
pnpm study import studies/examples/bystander
pnpm study launch bystander
```

Then open `http://localhost:5180/join/bystander`. The page asks for a Prolific ID, and you can type anything.

To change a study, edit the folder and import it again. That saves a new version. People already in the study stay on the version they started with, and `launch` moves new participants to the new one.

## Testing before you launch

A study with beats has a lot of ways to go, and you'll want to know they work before a real participant finds out for you. That's what `scenarios.yaml` is for. It sits beside `study.yaml`. Each scenario is a made-up participant in a condition, who does things at set times. An `expect` step says what should be true by then: which beats have happened, and what's in their feed. `studies/examples/bystander/scenarios.yaml` is a good one to read.

The runner goes through the API's own routes with a clock it moves forward, so the test exercises what a real participant would. [docs/guides/testing-studies.md](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/guides/testing-studies.md) lists every step and every kind of `expect`.
