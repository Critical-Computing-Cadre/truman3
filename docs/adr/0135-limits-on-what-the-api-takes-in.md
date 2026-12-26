# 135. Limits on what the API takes in

## Context

A security review of the API (2026-12-26) found four ways to stop the server for everyone, or to act as someone else:

- **A video upload that was cut off stopped the server.** The error had nothing to catch it, and the server ends itself on an error like that (`server.ts`). A researcher's connection dropping partway was enough. The S3 client has the same fault: it copies the stream it's given, and raises the error on its copy.
- **A request could be any size.** A route's body is read into memory before the route runs, so before anyone is asked to sign in.
- **A study could last any number of days.** A simulation goes through each one without a break, so a very large number held up every other request.
- **A study's exit or decline link could be any kind of link.** One that starts with `javascript:` ran as a script on the participant site's address, which the admin app shares.

## Decision

- **A request can be up to 2 MB** (`apps/api/src/body-limits.ts`). Photos, sheets, and bundles can be bigger, each up to what its route already took. Captions stay at 1 MB. All of them are only taken once whoever is sending has signed in. That's checked before any of it is read. The file lists every exception, so a new upload route needs a line there.
- **Videos aren't held to a limit there.** They go to storage as they arrive, and their route already checks who's asking, their size, and the lab's room.
- **The S3 client is never given a stream that can break.** `putStream` gives it a copy that can't, and calls the request off when the real one breaks.
- **A study can be up to 365 days** (`MAX_STUDY_DAYS`).
- **A study's links have to be http or https** (`isWebLink`): the exit and decline links, and a pre-roll ad's.
- **Both rules are checked when a study is saved or imported, and again where they matter.** Saving a version with a longer length or another kind of link is an error. For versions already saved, the simulator stops at 365 days, and the API leaves out a link that isn't a web address, so someone whose study had one sees its closing message. The participant site checks the exit and decline links once more before it opens them.

## Alternatives considered

- **Putting the two rules in the study's schema.** Saved versions are read through it each time a participant does anything, so one that broke a new rule would stop working for the people in it.
- **A limit at CloudFront or the load balancer.** It would only protect our own Truman, and neither has a setting for it without adding a firewall.
- **One larger limit for everything.** It would have to be 200 MB, for sheets.
- **Running simulations in a process of their own.** It would protect the API from any slow simulation. It's a bigger change, and a limit on length closes this one.
- **A Content-Security-Policy for the apps,** which would stop most scripts that shouldn't run. Still worth doing, and it needs testing against every page.

## Consequences

- **A study longer than a year can't be saved.** Raise `MAX_STUDY_DAYS` if someone needs one.
- **The limit is for each request.** It doesn't limit how many can be sent at once.
- **An upload checks who's signed in twice,** once before it's read and once in its route.
