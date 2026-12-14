---

title: Your data
description: What a Truman export contains, how to read the codebook and the event log, how withdrawal and deletion work, and how to make synthetic data before a study runs.
---

# Your data

A Truman export is a zip of spreadsheets with what every participant saw and did, plus a codebook that explains each column. This page covers how to get it and how to read it. It also covers how to delete one person's data when they ask.

## Download it

1. On the **Studies** page, press **Monitor and download** for the study.
2. Find **Download the data** and press **Download**.

You get a zip of CSV files and `codebook.md`. Two options sit above the button:

- **Shortest view to count (ms)** and **Longest view to count (ms)** set which views of a post count toward the per-person summary. Every view stays in the full data, so you can apply other limits later. Blank counts them all.
- **Include recruitment IDs** adds a file linking study data to people, for things like paying bonuses. Only a lab's owner sees this option. Don't share that file.

Owners and editors can download. Viewers can't. Each download is recorded, and **Who has downloaded it** lists them.

Photos that participants uploaded are a separate download, **Download photos**. It includes `photos.csv`, which ties each photo to the data.

Test participants are never in a download.

## What's in the zip

| File                                                          | What it has                                                                                                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `participants.csv`                                            | Each participant: their ID in this study, their version, their condition, how they were assigned, their world (`world_id`, and `world_values` where worlds were made for the study), and how far they got           |
| `summary.csv`                                                 | One row per person with totals: likes, flags, votes, follows, time active, views                                                                                                                                    |
| `events.csv`                                                  | The event log: everything participants did                                                                                                                                                                          |
| `impressions.csv`                                             | What each person was shown, in what order, and whether a post was removed or labeled then                                                                                                                           |
| `content.csv`                                                 | The study's own posts and comments, what participants wrote (`ad_why` is an ad post's own explanation for its label), and anything written by an account that something outside Truman acts as. `origin` says which |
| `stream_spells.csv`, `chat.csv`, `chat_seen.csv`              | On a live stream site: when each person was on a stream, what was said in their chat, and what went by while they were there. A line pinned while they were there is listed whenever it was said                    |
| `beat_runs.csv`                                               | Every decision about a beat, and how each line was worded                                                                                                                                                           |
| `answers.csv`                                                 | What beats asked participants in the feed, and what they answered, a row for each question. Only if something was asked                                                                                             |
| `placed.csv`                                                  | In worlds made for your study: every item scheduled from `watched.csv` or placed under an outside account's name, and whether it was written                                                                        |
| `assignments.csv`                                             | Every assignment in order, when a decision point moved anyone                                                                                                                                                       |
| `removals.csv`, `labels.csv`, and the other moderation sheets | What the version scripted, when a study has some                                                                                                                                                                    |
| `spaces.csv`                                                  | The study's communities, when a version has some                                                                                                                                                                    |
| `site_settings.csv`                                           | Each participant's final settings on the settings pages, a row for each setting their condition had, with `changed` true if they ever changed it, even back to the default. Only if the study has settings pages    |
| `recruitment_ids.csv`                                         | Only when asked for                                                                                                                                                                                                 |
| `codebook.md`                                                 | The guide to all of it                                                                                                                                                                                              |

`participant_id` is specific to this study. It isn't the person's Prolific ID. If you passed it to your survey as in [Consent, surveys, and debriefing](/guide/flow), it's the column you join on.

## The codebook

Open `codebook.md` first. It's written for this export, so it describes exactly what you have. It lists every file and column, each version of the study with its settings and the features on in each condition, when each version was open, and the event types that appear. It also says how many people's data was deleted, split into declined consent and withdrew.

Whatever your study used is frozen with its version, so you can write your methods section from here.

## Events

`events.csv` has one row for each thing a participant did: a `type`, who did it, what it was done to, a `payload` with the details, and when. Some types you'll use often:

| Type                                                 | Means                                                                                                                                                                                                                                        |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content.created`                                    | They wrote a post, comment, or message                                                                                                                                                                                                       |
| `content.liked`, `content.voted`, `content.reposted` | They reacted to something                                                                                                                                                                                                                    |
| `content.flagged`, `actor.reported`, `actor.blocked` | They flagged a post, or reported or blocked an account                                                                                                                                                                                       |
| `content.viewed`                                     | A post was on their screen, with `dwell_ms` for how long                                                                                                                                                                                     |
| `actor.followed`                                     | They followed someone                                                                                                                                                                                                                        |
| `content.opened`                                     | They opened a post's own page. On a video site, `from` says how: the grid, Up next, or autoplay                                                                                                                                              |
| `video.watched`                                      | How a video was watched: how long it played, how far they got, pauses, seeks, and whether the sound was on                                                                                                                                   |
| `stream.joined`                                      | They opened a live channel, with how far into the stream it was and which visit. How long they stayed is in `stream_spells.csv`                                                                                                              |
| `stream.hearted`, `stream.chat_refused`              | They sent a heart on a stream, or tried to send a chat line while timed out or inside slow mode's gap. A refused line's words aren't kept                                                                                                    |
| `world.joined`                                       | They took a place in a world made for the study, and through which join link                                                                                                                                                                 |
| `app.opened`, `app.closed`                           | They opened or closed the phone app, with how long it was open                                                                                                                                                                               |
| `push.permission`, `push.sent`, `push.opened`        | Whether they allowed notifications, each one sent to their phone, and each one they opened the app from                                                                                                                                      |
| `flow.step_completed`                                | They finished a step such as consent                                                                                                                                                                                                         |
| `notifications.filtered`                             | They pressed a chip above their notifications to see one kind. `filter` says which                                                                                                                                                           |
| `decor.pressed`                                      | They pressed something that's only for show, such as Marketplace. `key` and `label` say what, and `page` where                                                                                                                               |
| `site_page.opened`                                   | They opened a site page, a written one such as About, a settings one such as Notifications, or a preview one such as Marketplace. `page` says which, `kind` which sort, and `from` what opened it                                            |
| `site_page.left`                                     | They left a site page. `ms` is how long it was on screen with the tab in front, and `scrolled` how far down they got, 0 to 1. On a preview page, one visit covers the list and any item opened in it, so `scrolled` includes the item's view |
| `site_page.setting_changed`                          | They changed a setting on a settings page. `page` and `setting` say which, and `from` and `to` what it was and what they chose: `true` or `false` for a switch, or a choice's words                                                          |
| `ad.why_opened`                                      | They opened the sheet that explains an ad, from its label. `kind` is `post` or `preroll`, and `ad` says which: a post's ref, or a pre-roll's `id`. Only where the study has site pages on                                                    |
| `site_page.item_opened`                              | They opened an item on a preview page, such as something for sale on Marketplace. `page` and `item` say which, and `position` is its place in the list, from 0. An item opened by its address, such as after reloading, isn't recorded       |
| `site_page.action_pressed`                           | They pressed a button on a preview item, such as Message seller. `page` and `item` say which, `action` is 0 for the first button and 1 for the second, and `label` is its words                                                              |

Three things are worth knowing when you read it:

- **Scripted content appearing on schedule isn't an event.** The version already says when each post appears. To see what someone was shown, use `impressions.csv`.
- **Being in `impressions.csv` doesn't mean it was seen.** It means the post was in the list sent to their browser. `content.viewed` records time actually on screen.
- **There are two clocks.** `occurred_at` is the participant's browser clock, which can be wrong. `recorded_at` is when the server received it.

## Withdrawal and deletion

When a participant asks to withdraw, you delete their data:

1. Open **Monitor and download** for the study.
2. Under **Withdraw a participant**, type **Their recruitment ID** and a **Reason**.
3. Press **Withdraw**, then **Delete their data** to confirm.

::: warning This can't be undone
This permanently deletes everything about them in this study, including their events and any photos they uploaded. The page tells you how many recorded events were deleted.
:::

What's kept is a record that a deletion happened, with its reason, and a scrambled form of their ID that stops it entering this study again. They can still join other studies. Declining consent does the same thing automatically.

Deleted participants don't appear in any later download. Truman can't reach a zip you already downloaded, though, so if you exported before a withdrawal, delete that person from your own copies too.

In a shared world, what a withdrawn person wrote is blanked and marked `withdrawn`, so other participants' events still make sense. See [Several real people together](/guide/shared-worlds).

## Synthetic data

You can have data shaped like your study's before a single participant arrives. That lets you write and debug your analysis ahead of time.

1. On the **Studies** page, press **Simulate** beside a saved version.
2. Choose **At random** or **Personas**, and how many.
3. Tick **Keep them as synthetic data**, and press **Simulate**.
4. When it's done, press **Download synthetic data** on the same page.

Its codebook says at the top that nobody real took part.

Synthetic participants are never in the study's real data, its counts, or the Monitor page. Their timestamps are in the past, starting one study length ago. If you want real and synthetic rows together, combine the two downloads yourself.

## Before you share data

- Leave `recruitment_ids.csv` out.
- Your survey data probably contains Prolific IDs now. Remove that column.
- Participants' own posts and comments are in `content.csv`. Read them before you publish them.

## Share the study itself

A paper says what the feed was like in a paragraph. A replication bundle is the feed: one saved version of your study, whole, in a zip file. It has the site's settings, your conditions, every page, the cast, every post and comment, your beats and tests, and the pictures. It has no participants and no data.

On the **Studies** page, press **Replication bundle** beside the version you ran. Deposit the file with your paper, on OSF or Zenodo, or wherever your data goes.

Inside it:

- `README.md` says what it is, for someone who opens it without Truman, and has a sentence for your methods section.
- `study.json` is the study.
- `media/` has the pictures.
- `checksums.txt` has a checksum of every file, so anyone can confirm they have what you deposited.

Someone else loads it from **New study**, by choosing **From a replication bundle**. They get your study as a draft of their own, to look through, change, and run.

Two things to know before you share one:

- **Your consent text is in the file,** as a record of what participants agreed to. It isn't loaded into the other lab's study, which starts with placeholder text, since they have to use the wording their own ethics board approved.
- **Check you may share the pictures.** A bundle has every picture in the study. If some are other people's photos, their terms come too.

### Publish it to the library

On hosted Truman, and on any Truman with more than one lab, you can also put the study where other labs will find it. On the **Studies** page, press **Publish** beside the version.

1. Say **what the study tests**, in a few sentences, for someone deciding whether to copy it.
2. Add **the paper it's from**, as a citation or a link, if there is one.
3. Choose **what others may do with it**: CC BY 4.0, CC BY-NC 4.0, CC0 1.0, or "Ask the authors first".
4. Tick that you may share everything in it, including its pictures.
5. If you want, tick **Let anyone see it and download it**. Once it's listed, it also shows on the public [Library](/library) page, where anyone can read about it and download its bundle without an account. You can turn this on or off later, on the admin app's **Library** page.

On hosted Truman, whoever runs it looks at each study before it's listed. Until then it shows in the **Library** as waiting, to your lab only.

Other labs see it on their **Library** page, with what it tests, its conditions, and a few of its pictures. **Copy into my lab** gives them your study as a draft of their own. Their copy starts with placeholder consent text, as with a bundle.

What's published is the version as it was that day. Changing or archiving your study later doesn't change it. **Take down** on the Library page removes it. Copies other labs already made stay with them.

Take the bundle of the version that ran, not the newest one. The data's `study_version` column and the codebook say which that was.

The export can also be written from the command line. See [Studies as files](/developers/study-files).
