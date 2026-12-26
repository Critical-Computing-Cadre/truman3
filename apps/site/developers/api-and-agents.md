---

title: The API and agents
description: Truman's HTTP API and OpenAPI spec, personal access tokens and their limits, and the MCP server that lets an AI agent build studies.
---

# The API and agents

Everything the two web apps do, they do through one HTTP API. You can call the same API from a script, and an AI agent can call it through Truman's MCP server.

This page walks through that in order: where to find the spec, how to get a token, what a token is and isn't allowed to do, and how to connect an agent.

## The HTTP API

The API is `apps/api`, built with Hono and zod-openapi. Each route is declared with Zod schemas for what it takes and returns, and the OpenAPI spec is made from those declarations ([ADR 3](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0003-hono-zod-openapi.md)).

The API serves the spec itself, as OpenAPI 3.0:

```
GET /api/openapi.json
```

On a local setup that's `http://localhost:3000/api/openapi.json`. Point any OpenAPI client or viewer at it and you can browse every route.

The API answers under `/api`, which is what browsers use, and at bare paths, which health checks use (`/health` and `/health/ready`).

Routes fall into two groups:

- **Participant routes,** such as `POST /api/studies/{slug}/enter` and `GET /api/feed`. They use the `session` cookie a participant gets when they enter a study.
- **Admin routes,** under `/api/admin/`. They use the `researcher_session` cookie from signing in to the admin app, or a personal access token.

Every admin route checks the researcher's role on the team that owns the study: owner, editor, or viewer.

A request can be up to 2 MB. Photos, sheets, replication bundles, and videos can be bigger, once you're signed in. Anything over its limit is refused with a 413 or a 400, and what the limit is ([ADR 135](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0135-limits-on-what-the-api-takes-in.md)).

When many large uploads arrive at once, one can be refused with a 503 and a `Retry-After` header. Nothing was done with it, so send it again later ([ADR 136](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0136-what-one-person-can-make-the-server-hold.md)).

## Personal access tokens

A token lets a script or an agent act as a researcher without a browser ([ADR 64](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0064-agents-work-through-tokens-and-an-mcp-server.md)).

To get one, open **Access for agents** in the admin app and create a token. It starts with `truman_pat_` and it's shown once. The server keeps only a hash. A token lasts 90 days unless you choose otherwise, up to a year, and you can revoke it on the same page.

Send it as a bearer token:

```
curl -H "Authorization: Bearer truman_pat_..." https://truman.example.edu/api/admin/studies
```

The API treats the request as coming from the researcher who made the token, with their access.

### What a token can't do

A token can do a lot, but we draw one line. Anything that reaches real participants or their data is for a person in the admin app. The server refuses these from a token, with a 403:

- launching, stopping, or deleting a study
- withdrawing a participant
- downloading data, or participants' photos
- seeing or removing what participants write in shared worlds
- anything to do with Prolific
- approving what the cast says to participants, and changing the director's live controls
- making or revoking tokens
- making, listing, or revoking commons grants
- managing a team's members, invitations, or Claude key

The list is in one place, `apps/api/src/admin/tokens.ts`, and it's checked before any route runs. So the limits hold whatever is calling: the MCP server, a script, or anything else.

A token can do the rest. It can read and write drafts, check them, save versions, run scenario tests, simulate participants, and read the Monitor page's counts.

::: info Generated items are marked
Items a token adds to a draft are marked as generated, with the token's name, so a methods section can say what was generated.
:::

## The MCP server

`apps/mcp` is an MCP server. An MCP client, such as Claude Code or Claude Desktop, runs it as a program on your own computer. It talks to a Truman server through the admin API with your token.

To set it up, you need a copy of the repo and two settings:

- `TRUMAN_URL`: the Truman server's address
- `TRUMAN_TOKEN`: your token

For Claude Code, run this from the repo's folder:

```
claude mcp add truman --env TRUMAN_URL=https://truman.example.edu --env TRUMAN_TOKEN=truman_pat_... -- node apps/mcp/src/main.ts
```

::: warning Run it with `node`
Start the server with `node` directly, as shown. `pnpm` prints a line of its own first, which the client would misread.
:::

### The tools

Once it's connected, the agent has these tools. They're defined once, in `packages/agent-tools/src/tools.ts`.

| Tool                                      | What it does                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `list_studies`, `list_packs`              | Lists the researcher's studies, and the content packs a study can start from              |
| `start_study`, `open_draft`, `read_draft` | Starts a study, opens its draft, and reads everything in it along with the problems found |
| `add_item`, `change_item`, `remove_item`  | Edits the cast, posts, comments, and other items                                          |
| `save_settings`, `write_page`             | Saves a section of settings, or a page such as `beats.yaml` or the consent page           |
| `save_version`                            | Freezes the draft as a version                                                            |
| `run_scenarios`, `simulate`               | Runs the version's scenario tests, or sends simulated participants through it             |
| `monitor`                                 | Reads a running study's Monitor page, which has counts only                               |
| `call_api`                                | Calls anything else under `/admin/` in the API                                            |
| `recommend_to_researcher`                 | Tells the researcher what to do next, and does nothing itself                             |

The last two deserve a word. `call_api` is safe to have because the server enforces the limits on every path. `recommend_to_researcher` is how an agent handles what it can't do: it says what should happen, why, and where in the admin app, and a person does it.

The agent also gets a guide to Truman, [packages/agent-tools/guide.md](https://github.com/Critical-Computing-Cadre/truman3/blob/main/packages/agent-tools/guide.md). It says how a study is put together and how to work well. It's a good short overview for a person too. If you want to change what every agent is told, that file is the place to do it.

## Draft from a brief

Many researchers won't run an MCP client. For them, each draft in the builder has an Agent page, and the New Study page takes a brief ([ADR 65](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0065-draft-from-a-brief.md)). A researcher describes what they want: a whole study, personas to pilot it, or scenario tests for its beats.

Under the hood, it works like this:

- It runs on the server as a background job, with a Claude key, and the page shows each step as it happens.
- It has a budget for each run, $2 unless the researcher changes it. It stops when the budget is reached.
- It uses the same tools as the MCP server, through the admin API, with a token made for the run and revoked when it ends. So the limits above apply to it too.
- Each run is recorded in `agent_runs`: what was asked, each tool used, the cost, and why it stopped.

## Where to read more

- [docs/guides/for-agents.md](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/guides/for-agents.md) is the repo's guide to both ways of having an agent.
- [Studies as files](/developers/study-files) covers the command line, which is the other way to script Truman. It works on the database directly, so it's for whoever runs the server.

## Commons grants: making worlds from outside

A commons grant is a second kind of credential. It's for one study, and it lets software outside Truman make that study's shared worlds ahead of time ([ADR 110](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0110-worlds-made-on-request.md)). It reaches participants, which a personal access token never does, so a person makes it, on the study's **Commons** page. [Worlds made for your study](/guide/commons) is the researcher's side of this.

The study's `study.yaml` needs `worlds: { made: on-request }`, and a saved version.

Every route is under `/api/commons/v0` and takes the grant as a bearer token. It starts with `truman_cg_`.

```sh
BASE=https://your-truman.example/api/commons/v0
AUTH="Authorization: Bearer $GRANT"

# Which doors are open
curl -H "$AUTH" $BASE/about

# A world for 12 people in the condition "few", from version 1 of the study "commons"
curl -H "$AUTH" -H 'content-type: application/json' $BASE/worlds -d '{
  "studyVersion": "commons@1",
  "arm": "few",
  "size": 12,
  "values": { "script": "a" },
  "opensAt": "2027-01-11T14:00:00Z",
  "arrivalsCloseAt": "2027-01-12T02:00:00Z",
  "closesAt": "2027-01-14T14:00:00Z"
}'

# One address that fills two worlds evenly. Give its url to your recruiting platform.
curl -H "$AUTH" -H 'content-type: application/json' $BASE/join-links \
  -d '{ "worldIds": ["<id>", "<id>"], "fill": "balanced" }'

# How a world is now, and stopping it
curl -H "$AUTH" $BASE/worlds/<id>
curl -H "$AUTH" -X POST $BASE/worlds/<id>/pause
curl -H "$AUTH" -X POST $BASE/worlds/<id>/resume
curl -H "$AUTH" -X POST $BASE/worlds/<id>/close
```

A world's `state` is `planned` before it opens, `open` while it can take people, `running` once it's full or arrivals have closed, `paused`, or `closed`. A join link only works while the study is launched.

### Seats: accounts you act as

A seat is a member account in one world ([ADR 111](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0111-seats-and-the-record.md)). It isn't a participant and doesn't take a place.

```sh
# A seat. Its "pseudonym" is how the record names it.
curl -H "$AUTH" -H 'content-type: application/json' $BASE/worlds/<id>/seats \
  -d '{ "username": "helper", "kind": "resident", "profile": { "name": "Helper", "bio": "Here to help." } }'

# What it can do and see, each with a class and a JSON Schema for its input
curl -H "$AUTH" $BASE/seats/<seat>/catalog

# Do something. Send the same clientId again and it isn't done again.
curl -H "$AUTH" -H 'content-type: application/json' $BASE/seats/<seat>/act \
  -d '{ "action": "post", "input": { "text": "Hello" }, "clientId": "run-7-step-1" }'

# See what a member sees. Leaves no trace.
curl -H "$AUTH" -H 'content-type: application/json' $BASE/seats/<seat>/look \
  -d '{ "action": "read_feed", "input": {} }'

curl -H "$AUTH" -X POST $BASE/seats/<seat>/pause
curl -H "$AUTH" -X POST $BASE/seats/<seat>/resume
curl -H "$AUTH" -X DELETE $BASE/seats/<seat>
```

The catalog follows the study's features. With everything on, it has `post`, `comment`, `like`, `unlike`, `upvote`, `downvote`, `unvote`, `repost`, `flag`, `follow`, `unfollow`, `message`, and the looks `read_feed`, `read_notifications`, and `read_messages`. It's words only.

Wherever a look's answer names someone by `username`, their `pseudonym` is beside it: the same one the record uses.

An action goes to the same code a participant's does, so the study's rules apply to it. `act` answers `{ "eventId", "result" }`. `result` is `{ "id" }` of what was made, for a post, comment, or message, and `{ "ok": true }` otherwise. A repeat of the same `clientId` gets the same answer, even after the seat is paused or the world has closed.

### The record: what happened in a world

```sh
curl -H "$AUTH" "$BASE/worlds/<id>/record?limit=100"
curl -H "$AUTH" "$BASE/worlds/<id>/record?after=<next>&limit=100"
```

Events come oldest first. Pass a page's `next` back as `after` to read on. An empty page has `next: null`, and asking again with the same cursor is fine. A reader that keeps a cursor never misses an event.

```json
{
  "id": "4821",
  "cursor": "311",
  "worldId": "…",
  "at": "2027-01-11T14:03:22.000Z",
  "actor": { "pseudonym": "…", "kind": "participant" },
  "action": "content.created",
  "class": "write",
  "target": { "type": "content", "id": "…" },
  "payload": { "kind": "post", "text": "Hello" },
  "wiped": false
}
```

- `actor.kind` is `participant`, `cast`, `resident`, `stand-in`, or `platform`. A participant's pseudonym is the `participant_id` in the study's export.
- `class` is one of twelve: `write`, `reply`, `react`, `report`, `vote`, `message`, `look`, `answer`, `join`, `leave`, `withdraw`, `moderate`. `action` is Truman's own name for it.
- `payload.text` is what was written, as it is now. Once it's removed or withdrawn, `wiped` is true and there's no text.
- `target` is what it was done to: `content` by its ID, or a `member` by their pseudonym.
- Sessions, devices, and a member's private settings aren't in the record. Nor is what someone wrote for a moderator or the research team: an appeal, a report's reason, answers to the study's questions. Scripted posts that come due by their time aren't either: they're in the saved version.
- When someone withdraws, their events are deleted and one `member.withdrawn` event appears, with their pseudonym. Delete your copy of theirs when you see it.

### Simulated worlds: a clock you move

To rehearse a study before real people join, run its worlds with models playing the participants, on a clock you move ([ADR 116](https://github.com/Critical-Computing-Cadre/truman3/blob/main/docs/adr/0116-a-clock-the-caller-moves.md)). This needs a **simulation copy**: a second Truman with its own database, which no participant is ever sent to. A Truman that isn't one refuses everything in this section, and its `about` says `"clock": false`.

```sh
pnpm simulation        # makes the copy's database and starts it on port 3200
pnpm simulation url    # the copy's DATABASE_URL, for the commands below
pnpm simulation drop   # deletes the copy's database

# Set the copy up as you would any Truman, with its own database
DATABASE_URL=$(pnpm -s simulation url) pnpm admin setup "My lab" my-lab you@example.edu "Your name"
DATABASE_URL=$(pnpm -s simulation url) pnpm study import path/to/your-study
DATABASE_URL=$(pnpm -s simulation url) pnpm study launch your-study

# The admin app, pointed at the copy, to make a grant on the study's Commons page.
# It uses port 5181, so stop `pnpm dev` first if it's running.
API_PROXY_TARGET=http://localhost:3200 pnpm --filter @truman3/admin dev
```

`pnpm simulation` starts the API only. A grant has to be made on the copy itself: one from your own Truman doesn't work there. Then:

```sh
BASE=http://localhost:3200/api/commons/v0

# A simulated world. Its time starts at opensAt and stays there until you move it.
curl -H "$AUTH" -H 'content-type: application/json' $BASE/worlds -d '{
  "studyVersion": "commons@1", "arm": "few", "size": 12, "simulated": true,
  "opensAt": "2027-01-11T14:00:00Z",
  "arrivalsCloseAt": "2027-01-12T02:00:00Z",
  "closesAt": "2027-01-14T14:00:00Z"
}'

# A stand-in: a seat that plays a participant. Only a simulated world takes one.
curl -H "$AUTH" -H 'content-type: application/json' $BASE/worlds/<id>/seats \
  -d '{ "username": "played_1", "kind": "stand-in" }'

# Move the world's clock forward
curl -H "$AUTH" -H 'content-type: application/json' $BASE/worlds/<id>/clock \
  -d '{ "to": "2027-01-11T21:00:00Z" }'
```

- **A simulated world's `now` is its own.** Its state, what a seat sees, and the time on everything a seat does all follow it. Other worlds are untouched.
- **Moving the clock makes what came due happen:** the cast's beats, oldest first, each stamped with the time it was due. Scripted posts appear by their time, as always. Moving to the same time again does nothing more.
- **It only goes forward.** An earlier time is refused with `clock-backwards`. A world that isn't simulated is refused with `not-simulated`.
- **It closes by its own clock,** when that reaches `closesAt`. The cast does nothing after that.
- **No real person can be in one.** A join link that names a simulated world is refused.
- **A beat that waits for a researcher's approval happens as written,** since nobody is watching a rehearsal.
- **In one simulated world, everything happens one at a time,** in the order it arrives: moves, actions, looks, pausing or closing the world, and making or pausing a seat. A close sent while a move is under way happens after it, at the time moved to. Different worlds don't wait for each other.
- **A copy's database is only for a copy.** A Truman started any other way refuses a database that holds simulated worlds. `pnpm simulation drop` needs the copy stopped first.
- **A stand-in is a seat like a resident for now.** It gets the same catalog and rules, and the record marks it `stand-in`. It doesn't get what a study does to each participant: consent and the flow, beats for each participant, decision points, or questions in the feed.
- **The cast's improvised lines are their fallback or rehearsed lines,** so a rehearsal costs nothing. Start the copy with `SIMULATION_WRITER=true` to have a model write them.
- **A copy doesn't count a grant's calls,** and sends no push notifications.

### When a call is refused

The reply is `{ "error": "<code>", "message": "<why>" }`:

| Status | Code                                                            | When                                                                                                                 |
| ------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 401    | `no-grant`                                                      | No grant, or one that's revoked or expired                                                                           |
| 403    | `wrong-study`                                                   | Asking for a world from a version of another study                                                                   |
| 404    | `not-found`                                                     | A world or seat that isn't this grant's: another study's, removed, or never there. The answer is the same for each   |
| 409    | `world-not-open`, `world-paused`, `world-closed`, `seat-paused` | The world or the seat can't take that now                                                                            |
| 409    | `rule`                                                          | The site refused the action, with its own message                                                                    |
| 409    | `not-simulated`, `clock-backwards`                              | Moving the clock of a world that isn't simulated, or to a time before its present                                    |
| 422    | `unknown-action`                                                | An action that isn't in the seat's catalog                                                                           |
| 422    | `invalid`                                                       | Input that doesn't fit, such as a condition the version doesn't have, or a world that would outlast the study's days |
| 429    | `too-many-calls`                                                | More than 600 calls in a minute. Nothing was done, so the same call can be made again later                          |

Truman follows version 0.3 of the contract. The doors still closed are civic parts (a document on a seat, votes, and motions) and scheduled events: `about` says `false` for each. The clock is open only on a simulation copy, described above.
