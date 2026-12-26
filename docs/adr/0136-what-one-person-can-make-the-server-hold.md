# 136. What one person can make the server hold

## Context

Each copy of the API has 2 GB of memory and serves every lab. ADR 135 limited how big one request can be. The same security review (2026-12-26) found other ways one person could use up that memory, or stop the server:

- **Many large uploads at once.** An upload takes up to five times its size in memory while it's read and checked. We measured 200 MB of uploads taking up to 970 MB.
- **A zip that lies about its size.** The limit on unzipped size believed what the zip said. A 10 MB one could unzip to hundreds.
- **Files that take far more to read than their size.** Reading 200 MB of JSON takes several gigabytes, and it zips to almost nothing. A few hundred kilobytes of YAML, or a sheet with the same column thousands of times, held the server up for many seconds, and it does nothing else meanwhile.
- **A study's videos, all in memory at once.** Publishing a study, copying one from the library, and downloading a bundle each read everything whole.
- **Live connections that were never closed.** A HEAD request to `/live` left one open for good, and one participant could open any number.
- **Any number of simulations.** The check for one already running could be passed by asking twice at the same moment.
- **Work in the background with nothing to catch its errors.** The server ends itself on an error nothing catches. An agent's step cut in the middle of an emoji was enough, since the database won't store half of one.
- **Video watching added up again for every report.** One request can hold 200 reports, and each read every earlier one.

## Decision

- **Uploads take room before they're read** (`apps/api/src/room.ts`). Each copy of the API has room for 120 MB of participants' uploads, 44 MB of researchers' pictures and captions, and 201 MB of sheets and bundles, which is one of the largest. They're kept apart, so one lab's large zip never keeps participants from posting or other labs from adding pictures. One participant can take up to 101 MB, a post with ten of the largest photos. When there's no room, the answer is 503 and to try again in a minute, or 429 from the commons API.
- **Other requests take room too,** 32 MB in all and 8 MB for one address, since they're read before anyone signs in.
- **A request of up to 100 KB isn't counted as it arrives,** whatever it's for, so signing in and posting words always work.
- **A zip is measured by the larger of the two sizes it gives for each file,** and can have 20,000 files. What's unzipped takes room as well, 200 MB in all.
- **Up to 10 MB of an upload can be text,** which counts for twenty times its size in that room. A sheet can have 20,000 lines, and a bundle 375,000 values, which comes to over 20,000 posts and comments. A study with more text or values than that is refused when its bundle is made, not when someone loads it. Eatsnap, our largest example, has under 0.1 MB of text and a few hundred rows.
- **A YAML file can be up to 200,000 characters, and a study can have 500 conditions.** The longest YAML in our examples has 5,000 characters. All of a study's YAML is read by `readYaml` in `packages/core`, which looks for repeated keys itself, since the library takes far longer the more there are.
- **Checks go through a study's posts, comments and people once,** not once for each of them.
- **Bundles are made as they're sent** (`apps/api/src/zip.ts`), and a copy from the library reads only the two files it needs. A bundle can be up to 4 GB, the most this kind of zip holds.
- **A HEAD request closes whatever the GET would have sent,** for every route.
- **A participant can have five live connections.** Opening another closes the oldest, and tells that page, which connects again when someone looks at it. Each checks every five minutes that they're still signed in.
- **A lab can have two simulations going, and each copy of the API four.** A lock in the database keeps two asked for at once from both starting. When the server stops, it marks the ones it was running as stopped, so they don't take their lab's turns.
- **Background work goes through `inBackground`** (`errors.ts`), which logs an error and doesn't stop the server.
- **Watching is added up once for each video in a request,** and then added to. One person's reports take turns, so a beat that two of them pass together isn't missed.
- **A published study's file is stored before it's listed,** so nobody's shown one they can't copy yet.

## Alternatives considered

- **More memory.** It raises the number of uploads it takes and costs more every month.
- **Writing uploads to disk as they arrive.** It would remove the limit on zips. It's a larger change to every route that reads one, and worth it if labs meet the limit.
- **Having uploads wait for room, not refusing them.** Kinder when it's briefly busy. But a wait has to end sometime, so there'd be a refusal to write either way.
- **Counting uploads as their bytes arrive, not by the size they say.** It would hold less room for a slow upload. It also means turning some away partway through, and taking over how a request is read.
- **Closing every live connection after ten minutes.** The page connects again by itself, but could miss something in between.
- **Reading uploads in a process of their own,** which could run out of memory or time without stopping the server. It would hold against files nobody has thought of yet. It's a larger change, and the next step if limits like these turn out not to be enough.

## Consequences

- **The room is for one copy of the API.** With several, there's more in all.
- **All the room full at once could take nearly all of the server's 2 GB.** There's room for about 400 MB in all, and an upload takes up to five times its size. So raise one limit only by lowering another.
- **Publishing a study with gigabytes of video can take longer than CloudFront waits.** The page then shows an error, though the study is published a little later.
- **Room can run out.** Someone who sets out to can use it up for a while, and large uploads of that kind are refused until they stop. Before, the server would have stopped for everyone.
- **While one lab sends a very large zip, other labs' zips wait.** They're asked to try again, for as long as the first takes to send. Pictures aren't affected.
- **A simulation that a crash cuts off counts for its lab for half an hour.**
- **A study saved before this is bundled the same way,** and one published before this can still be copied.
- **Live connections are limited for each participant,** not in all.
- **A bundle can be made that's too large to load here.** One can hold 4 GB of pictures and videos, but an upload only 200 MB. A larger one is for keeping or sharing, and its study can still be copied from the library.
- **A bundle's pictures aren't checked against their names as it's made.** They are when it's loaded.
