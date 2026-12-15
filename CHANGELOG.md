# Changelog

What's changed in Truman 3, newest first. Each release's notes are also on [GitHub Releases](https://github.com/Critical-Computing-Cadre/truman3/releases). What Truman 3 does today, in full, is in [FEATURES.md](FEATURES.md).

## 3.0.0-beta.4 (2026-12-15)

Still a beta. Everything merged since 3.0.0-beta.3, pull requests #246 to #265, and the follow-ups to the site pages in #266.

### Site pages: the parts of a site that were only for show

A study turns each of these on with a feature, so a launched study doesn't change.

- **Search** (`search`): the box finds posts, people and communities a participant could already see, in the condition's feed order, with tabs and recent searches. Each search and each result opened is recorded (ADR 128).
- **Written pages** (`sitePages`): About, Help, Press, Cookies and the like open a page in the site's own look, which a study can rewrite, give a condition its own version of, or hide. Saving a version copies the default pages in. Opening and leaving a page are recorded (ADR 129).
- **Settings pages** like each kind of site's, such as Notifications, Display and Audience: switches and choices that are remembered and recorded and change nothing else. A debrief says so at the study's end, or the study's survey does (ADR 130).
- **Preview pages:** Marketplace, Video, Events and other for-show features open sample items and an item view whose buttons say they aren't open yet. The items can differ by condition and are in the export as `preview_items.csv` (ADR 131).
- **Why am I seeing this ad:** an ad's label, on a post or a pre-roll, opens a sheet with the study's words or a default, which leads to Ad preferences, a settings page of topic switches (ADR 132).
- The builder has a Site pages section for all of these, with a tab for each condition.
- A settings switch or choice keeps its focus while it saves, a settings page with decor off draws no empty list, and the browser tests drive more of the builder's settings editor (#266).

### Studies and the builder

- A shuffled feed can keep posts someone has seen where they were (`seenLast: false`), so going back to the feed doesn't move them (ADR 125).
- The exit step can have a message under the thanks, such as "One last step: a short survey." The join page says "Signing you in…" instead of showing an empty ID box.
- Every builder page says which study it's in, where you are, and whether your work is saved. A disabled button says why on the page, grey text has more contrast, and the app asks before you leave unsaved changes (ADR 127).

### Contributing

- What to do when a study needs something Truman doesn't: a setting, a contribution to `main`, or the lab's own copy. Hosted Truman runs only `main` (ADR 124, and `docs/guides/beyond-what-truman-does.md`).
- CONTRIBUTING.md covers working with AI agents, and AGENTS.md points agents other than Claude Code to the rules.

### Running at scale

- The load test times searches against their own target of 500 ms. Three flaky tests were fixed: the commons rate limit now uses the API's clock, and two test files no longer race to make the storage bucket.

### Documentation

- 131 decision records in `docs/adr`.

## 3.0.0-beta.3 (2026-12-04)

Still a beta. Everything merged since 3.0.0-beta.2, pull requests #229 to #243.

### Several participants in one world

- Everyone's votes, likes, poll choices and karma count for everyone in a shared or made world, or only each person's own, by study or by condition. A Forum study can fold comments below a score, with a Show button (ADR 119).
- Scheduled and placed items: the same watched items, run at set times in every made world, and marked in the record and the export (ADR 120).
- The civic door: people in a made world read an agent's mandate, vote on its limits, and raise motions such as a recall, from a Community page with a banner and a notification while a vote is open (ADR 122).
- In a simulated world, stand-ins answer the study's questions as participants would (ADR 121).
- The Long Commons contract is at version 0.4.

### Running at scale

- The API adds copies as people arrive and takes them away when it's quiet: 2 to 4 in production, on CPU and on requests per copy. Rate limits are counted in the database, so they hold across copies (ADR 123).
- Database connections are fitted to each database's limit, with a test for every stage and an alarm at 80%.
- A world's feed finds its posts and its members' votes by index. Before, every feed read every post and every person on the site, so feeds slowed as the whole site grew.
- Postgres keeps a record of each query's time (`pg_stat_statements`), where the database allows it.
- The load test votes and opens post pages, with a Forum world of 25 to run it on.

### Documentation

- 123 decision records in `docs/adr`.

## 3.0.0-beta.2 (2026-11-30)

Still a beta. Everything merged since 3.0.0-beta.1, pull requests #186 to #226.

### Kinds of site

- A seventh kind, Live stream: a recorded video played as if it were live, with a chat beside it where the cast talks, participants can write, and the viewer count moves (ADR 112, 113).
- Moderation in a stream's chat, as study material: removed lines, timeouts, a pinned line, and slow mode (ADR 114).
- A chat editor in the builder, and chat in the export: what was said, and which lines went by while each participant was there (ADR 115).
- A demo of each kind of site, from its sample content, linked from the public site (ADR 117).

### On a phone

- Every kind of site behaves like an app on a phone: tabs along the bottom, bars that hide while scrolling, a whole screen to write a post, replies from the bottom of the screen, chips to narrow notifications, Forum's Inbox, and a settings page (ADR 104 to 107).
- The phone app for participants is ready for the stores, and a study's join link opens it when it's installed (ADR 108). It isn't in the stores yet.

### Outside projects and simulated worlds

- A commons grant: a credential for one study, for an outside project that makes its own worlds and seats (ADR 110, 111).
- Simulated worlds on a separate simulation copy, with a clock the caller moves, for rehearsing a study without real people (ADR 116).

### Security

- Fixes for what the code scanner found: slow patterns on text participants write, and a pasted link.
- An agent using a researcher's token can't see participants' uploaded photos or decide on a live community's posts. Images from a failed post are removed. Sign-in is rate limited by address as well as by account, and the hosted site sends security headers on every page.
- Each release publishes the API's container image, with a signed statement of where it was built (ADR 109).
- The container installs pnpm pinned by its hash.
- Dependency updates, including every one with a known advisory. The phone app's lockfile is back in step with its package file, with a test that keeps it so.
- Property tests with fast-check on the logic whose inputs are open-ended: assignment, post text, streams, export cells, and study files (ADR 118).
- An OpenSSF Best Practices badge, at the passing level.

### Documentation

- A guide for labs coming from Truman 2.0.
- The public site and the researchers' guide brought up to date with all of the above.
- 118 decision records in `docs/adr`.

## 3.0.0-beta.1 (2026-11-26)

The first tagged release. It's a beta: friends of the project are trying it, and no study has been run on it for real yet.

Everything since the repository started on 2026-11-01. Truman 3 is a new codebase, so there's nothing to upgrade from.

### Kinds of site

- Six templates: Classic, Forum, Short posts, Photo, Short video, and Video platform, each with sample content and a light and a dark look.
- About 60 features a study turns on or off, for everyone or for one condition.
- Video on posts, with watching records, pre-roll ads, and captions.

### Building and designing a study

- A builder in the browser, where posts are edited in the feed, with several researchers in one draft.
- Studies as folders of files, with checks that say what to fix.
- Conditions, study time that's each participant's own, studies that last days, decision points for adaptive designs, and questions in the feed.
- Content packs, examples to start from, and a draft written from a brief.

### A cast that acts

- Beats: the cast does something when time passes, a participant acts, or a video has been watched.
- Live writing by a language model, with a check on every line, fallback lines, budgets, a pause switch, rehearsed lines, and approval for Wizard of Oz studies.
- A community written by a model: drafted ahead for a researcher to read, or written while the study runs, for a condition or for each participant.
- Persona cards, edited as a form.

### Moderation, and shared worlds

- Removals, warnings, a moderation log, labels, bans, automatic rules, holds, and appeals, as things a study scripts.
- Several real participants in one world, with live updates and a load test.

### Recruiting, running, and data

- Prolific, with reminders and bonuses. CloudResearch Connect, SONA, and any panel that uses links.
- A monitor page, pilot runs kept apart, and withdrawal that deletes a participant's data.
- An append-only event log of what was shown and what was done, exported as CSV with a codebook.
- Scenario tests, simulated participants, and personas a model plays.

### Sharing

- Replication bundles, a library of studies, and a public library.
- Reference studies in the repository, with demos on the public site.

### Hosting and security

- Hosted Truman: labs apply and are approved, with limits, a key for each lab, and each lab's own Claude key.
- Participants' photos served only to people in their world, and scanned before they're stored.
- A security contact, policy, and `security.txt`.
- Code scanning, pinned workflow actions, Dependabot, and a list of dependencies (SBOM) attached to each release.
- Deploys from GitHub: staging on every merge, production on a person's approval.

### For developers and agents

- An HTTP API described with OpenAPI, access tokens, an MCP server, and a command line.
- 103 decision records in `docs/adr`.
