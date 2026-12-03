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

A second test, after the first version of this decision reached staging, ran 250, 500 and 1,000 people with a rule that only watched CPU. The rule never added a copy. At 1,000 people the feed's median was 3.7 s, but the copy's CPU averaged 51%, and never stayed over 60% for the 3 minutes the rule waits for. Requests were waiting for one of its 10 database connections, and a copy that's waiting isn't using CPU. Requests per copy did follow the slowdown: pages were quick at 2,471 a minute (feed median 71 ms), slow at their tail at 4,662, and slow throughout at 6,240. The `db.t4g.micro` database's CPU averaged 77% at 1,000 people, through those 10 connections.

Two more runs of 1,000 people looked at the database itself. Postgres's own record of each query's time (`pg_stat_statements`, migration 0093) found three queries, all building the feed, took 86% of its time: the world's posts (49%), authors' karma from votes (23%), and members' votes (13%). The world catch-up, which runs on every request, took under 0.2%. Asked how it ran them, Postgres read every row of `content` (42,778, to return a world's 101) and every row of `actors` (9,150, to find a world's 25). So each feed cost more as the whole site grew, not only its own world. That's also why each test was slower than the one before at the same 1,000 people: each left more rows behind.

## Decision

- **The API adds and removes copies by itself,** between `apiTasks` and `apiMaxTasks` in `infra/lib/stages.ts`:
  - 1 to 3 on staging;
  - 2 to 4 in production, so one copy crashing or being replaced never takes the site down.

  A copy is added when the copies' average CPU stays over 60%, or when each copy is serving over 2,000 requests a minute (`ALBRequestCountPerTarget`), with a minute between additions. Whichever rule wants more copies wins. Only the CPU rule takes copies away: one goes after 15 minutes under 60%, slowly because each copy holds its viewers' live connections, and they have to connect again when it goes. `apiMaxTasks` caps what the API can cost. `-c apiTasks=0` still stops everything, and turns scaling off.
- **A deploy sets the number of copies to the fewest,** and the rule adds more from there. Leaving the count out of the template would keep a busy site's copies through a deploy. But the API would then never start again after a `-c apiTasks=0` deploy, because with no copies running there's no CPU for the rule to see. And production would stay at 1 copy until it was busy. A deploy during a busy hour drops back to the fewest, and the rule adds copies again within minutes.
- **Each copy's database connections are a setting,** `DATABASE_POOL_SIZE` (from `databasePoolSize`, and 10 where it isn't set): 20 on staging and 19 in production. They're the most that fit at the worst moment, `mostDatabaseConnections` in `infra/lib/stages.ts`. That moment is when the rule has added every copy it may and a deploy is replacing them, which runs up to twice as many, while the database update and an admin task (10 each) run too. It has to fit within what the database lets Truman open: RDS sets `max_connections` from the instance's memory (79 on a micro, 181 on a small, read from both on 2026-12-03), less 5 kept for administrators. Over that, the database refuses a connection and the request that needed it fails. A test checks every stage, so a change to copies or connections that could go over doesn't deploy.
- **Rate limits are counted in the database,** in `rate_limits`, so they hold however many copies run. The limits counted there are:
  - joining a study;
  - signing in, and signing in from one address;
  - password resets and applications;
  - the Long Commons' calls.

  The key is an address, or an address and an email, and only its SHA-256 hash is written. Each count is deleted once it's an hour old. Windows are fixed minutes, so a key can make up to twice its limit across the edge of two minutes. That's still enough to slow down guessing.
- **A world's content and actors are found by index,** so a feed's cost depends on its world, not the site. A new index, `content_scripted`, finds a study's scripted content of every kind (the one before covered only posts), and members' votes are looked up among the world's own actors. A test asks Postgres how it would run the queries for a feed, for live updates and for a story, and fails if it would read all of `content`.
- **Three new alarms watch the database** that every copy shares:
  - its free memory falls under a tenth of the instance's;
  - its CPU credits fall under a tenth of what it can bank. RDS runs T4g databases in unlimited mode, so past its credits it's billed for the extra CPU rather than slowed. A database that keeps using up its credits wants a larger size;
  - its connections reach 80% of what it lets Truman open (140 of 176 in production).

  The `api-busy` alarm (CPU over 85% for 15 minutes) now means the API has every copy it may have and still needs more.

## Alternatives considered

- **Letting the requests rule take copies away too.** The third test showed why not: once the database is the limit, people wait longer between requests, so requests per copy falls while pages are slow. It took a copy away mid-test and dropped 500 live connections.
- **Scaling on CPU alone.** The first version did, and the second test showed it never adds a copy when the copies are waiting on the database.
- **Scaling on response time.** It's what people feel, but it also rises when the database is slow, and more copies then make that worse. Requests per copy rises only with people.
- **Counting rate limits in Redis or ElastiCache.** It's faster, but it adds a service to run and pay for, and the limits are only asked on joins, sign-ins and the Long Commons' calls.
- **Bigger fixed sizes instead of copies.** It pays for the busiest hour all the time, and still has a ceiling.
- **Aurora Serverless for the database,** which grows and shrinks too. It's a migration and a different bill. Whether it's needed waits for the test with several copies, which shows where the database becomes the limit.

## Consequences

- **Production costs one more API container at all times.** At Fargate's listed prices for 1 CPU and 2 GB on ARM, that's roughly $30 a month. More while it's busy, up to `apiMaxTasks`.
- **Rate limits now cost one database write each.** That only applies to joins, sign-ins and the Long Commons' calls. If deleting old counts fails, it's logged, and the request is answered as usual.
- **The thresholds here aren't final.** 2,000 requests a minute comes from one copy's test. The next test, with these rules, shows 2 and 3 copies being added and whether the database then becomes the limit.
- **Staging's database is now a `db.t4g.small`, like production's.** A micro would leave it 9 connections per copy (fewer than the 10 it had), and its load tests would understate the database. It costs about twice a micro's hourly price while staging runs. A larger database also raises how many copies production can add before connections, not copies, are the cap.
- **The database is likely the next limit.** Its CPU averaged 77% at 1,000 people through one copy's connections. Production's `db.t4g.small` has the same 2 CPUs. Growing it, or moving to Aurora Serverless, is a decision waiting on the next test.
- **Simulated worlds still keep their order in one copy's memory** (`inTurn` in `apps/api/src/commons/worlds.ts`). That's fine while the simulation copy runs alone and isn't hosted. It would need a database lock if it ever were.
