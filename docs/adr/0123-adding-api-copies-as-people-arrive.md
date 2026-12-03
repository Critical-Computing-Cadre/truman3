# 123. Adding API copies as people arrive

## Context

A hosted Truman (ADR 70) runs many labs' studies at once, and their launches don't coordinate. A few Prolific launches in the same hour can put thousands of people on the site together. Until now one API container served everyone, with nothing to add another when it was busy, and a crash or a bad deploy left no copy running.

Most of the API was already safe to run as several copies. Each of these is claimed in the database before it's done, so two copies can't both do it:

- a cast member's beats;
- AI-written community days;
- Prolific reminders;
- push notifications;
- closing a vote.

Live updates are found by looking in the database (ADR 68), and database updates run as their own task (ADR 86). Two things weren't safe:

- **Rate limits were counted in each copy's memory,** so with N copies every limit was N times looser.
- **The number of copies was fixed.**

A load test on staging on 2026-12-03 found the first limit. It used one copy (1 CPU, 2 GB), a `db.t4g.micro` database, and 100, 120 and 250 made-up people in a Forum study. One copy met the page target at 120 people at once, and just missed it at 250: the feed's 95th percentile was 1,015 ms, and nothing failed. Neither CPU ran out (the API averaged 46%, the database 34%). The API's 10 database connections, the driver's default, were all in use at every step. The full results are in the vault note "Horizontal scaling design".

## Decision

- **The API adds and removes copies by itself,** between `apiTasks` and `apiMaxTasks` in `infra/lib/stages.ts`:
  - 1 to 3 on staging;
  - 2 to 4 in production, so one copy crashing or being replaced never takes the site down.

  A copy is added when the copies' average CPU stays over 60%, with a minute between additions. One is taken away after 15 minutes below that, because each copy holds its viewers' live connections, and they have to connect again when it goes. `apiMaxTasks` caps what the API can cost. `-c apiTasks=0` still stops everything, and turns scaling off.
- **A deploy sets the number of copies to the fewest,** and the rule adds more from there. Leaving the count out of the template would keep a busy site's copies through a deploy. But the API would then never start again after a `-c apiTasks=0` deploy, because with no copies running there's no CPU for the rule to see. And production would stay at 1 copy until it was busy. A deploy during a busy hour drops back to the fewest, and the rule adds copies again within minutes.
- **Each copy's database connections are a setting,** `DATABASE_POOL_SIZE` (from `databasePoolSize`, default 10). Connections per copy times `apiMaxTasks`, plus a few for a deploy's one-off tasks, has to stay under what the database allows.
- **Rate limits are counted in the database,** in `rate_limits`, so they hold however many copies run. The limits counted there are:
  - joining a study;
  - signing in, and signing in from one address;
  - password resets and applications;
  - the Long Commons' calls.

  The key is an address, or an address and an email, and only its SHA-256 hash is written. Each count is deleted once it's an hour old. Windows are fixed minutes, so a key can make up to twice its limit across the edge of two minutes. That's still enough to slow down guessing.
- **Two new alarms watch the database** that every copy shares:
  - its free memory falls under a tenth of the instance's;
  - its CPU credits fall under a tenth of what it can bank. RDS runs T4g databases in unlimited mode, so past its credits it's billed for the extra CPU rather than slowed. A database that keeps using up its credits wants a larger size.

  The `api-busy` alarm (CPU over 85% for 15 minutes) now means the API has every copy it may have and still needs more.

## Alternatives considered

- **Scaling on requests per copy as well as CPU.** It reacts sooner, but the right number needs a test with several copies. Left until that test is run.
- **Counting rate limits in Redis or ElastiCache.** It's faster, but it adds a service to run and pay for, and the limits are only asked on joins, sign-ins and the Long Commons' calls.
- **Bigger fixed sizes instead of copies.** It pays for the busiest hour all the time, and still has a ceiling.
- **Aurora Serverless for the database,** which grows and shrinks too. It's a migration and a different bill. Whether it's needed waits for the test with several copies, which shows where the database becomes the limit.

## Consequences

- **Production costs one more API container at all times.** At Fargate's listed prices for 1 CPU and 2 GB on ARM, that's roughly $30 a month. More while it's busy, up to `apiMaxTasks`.
- **Rate limits now cost one database write each.** That only applies to joins, sign-ins and the Long Commons' calls. If deleting old counts fails, it's logged, and the request is answered as usual.
- **The thresholds here aren't final.** The next test runs 2 and 3 copies on staging, and 20 connections per copy, to set them. Until then they're a starting point.
- **Simulated worlds still keep their order in one copy's memory** (`inTurn` in `apps/api/src/commons/worlds.ts`). That's fine while the simulation copy runs alone and isn't hosted. It would need a database lock if it ever were.
