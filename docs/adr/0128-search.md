# 128. Search that finds what the feed would show

## Context

The search box on every site was only for show. Pressing it said "not available right now" and recorded the press (`decor.pressed`). Studies that want search, such as ones about finding information or about what people look for, had nothing to use.

A participant who searches should find only what they could already see. A post a moderator removed, a post in a condition they aren't in, a post that hasn't appeared yet, and a person who isn't in their cast must not turn up. A second set of visibility rules for search would drift from the feed's, and a mistake there would show a participant something the study hid from them.

What a participant types is their data. It has to be in the export, and withdrawal has to delete it.

## Decision

**A feature, `search`.** It can be on or off for the study, or for one condition. Off, the box is only for show, as before. It's off in every template in `packages/core/src/features/templates.ts`, so studies that already exist behave the same. It's on in every starter in `studies/starters`, so new studies get it.

**Posts go through the feed.** `GET /search` calls `buildFeed` with a `search` option (`surface: "search"`). The option adds one more test to the feed's own list of tests for a post, so visibility, conditions, bans, hidden posts, muting and the rest are the feed's. A post matches if its words, or its title when titles are on, match. Only posts match: comments and reposts aren't searched, and a repost of a matching post isn't a second result. A removed post leaves results, because its words are withheld from everyone but its author, and its author still finds it.

**Matching is in memory.** `matchesSearch` in `packages/core/src/search.ts` lowercases, takes accents off, and splits on anything that isn't a letter or digit. Every word searched for has to start some word in the text, in any order. "sale" finds "Sales up" but not "Wholesale", and "cafe" finds "Café". A search is up to 100 characters. The rows are the ones `buildFeed` has already loaded, so there's no index and no migration.

**Order.** Results come out in the order the condition's ranker gives the feed (new, ranked, shuffle, and so on), so a pinned matching post is first as it would be at home. There's no ranking by how well a post matches. Match is a filter, not a score. People and communities come in the order the cast and the community list have them.

**People and communities.** People match on name, username or bio. The participant themselves, withdrawn and outside actors, and actors for other conditions are left out. Communities match on name, key or description, and only when `spaces` is on. People results include someone the participant has blocked or muted. That's deliberate: it's how search works on real sites, and the study that wants otherwise is asking about something else. The feed still leaves out a muted person's posts, and a blocked person's posts when the study's `removeBlocked` setting is on, so such a person shows under People but their posts don't show under Posts.

**Tabs.** Top, Posts, People and Communities (the last only with spaces on). Top shows the first 5 posts, the first 3 people, and all communities. The other tabs show everything found. There's no paging.

**Hashtags.** A word starting with `#` still goes to its tag page when hashtags are on. Otherwise it's a search.

**Recording.** `search.submitted` carries the query, the tab, and how many posts, people and communities were found. Those are totals before the caps on Top, whatever tab was open. `search.result_opened` carries the query, the kind of result, and `rank`, counted from 1 within the list the result was in. On Top, posts and people rank separately. Both have no class in `EVENT_CLASSES` (`null`, like `page.viewed`) and a line in the codebook.

Each submission (pressing Enter, switching tab, or clicking a recent search) puts a new id, `s`, in the address. The API uses it as the event's `clientEventId`, so refetching or reloading the page doesn't record a second `search.submitted`. Going Back to an earlier search keeps its id and isn't recorded again. A search with no `s` gets a random id.

A search in a paused or closed world is still recorded, the same as feed GETs record impressions: GETs aren't stopped by the world's state.

**Recent searches.** When the box is empty the page lists the last 5 different queries, read from the participant's own `search.submitted` events. They aren't stored anywhere else. The words are only in events, and events are deleted by participant, so withdrawal deletes them and the export has them.

**Where the box is.** The top-bar box goes to the search page. On a phone, many layouts have no room for it in the top bar, so the Explore page has a box (shown only when `search` is on). That's the way in on a phone for layouts whose tabs lead to Explore, which exists when trending, who to follow, or the Explore grid is on.

## Alternatives considered

- **Postgres full-text search with a GIN index.** It would rank by match and stem words. It would also need a migration, a second place that decides what a participant can see (the SQL, beside `buildFeed`), and a way to keep per-condition and per-world rules in step. `buildFeed` already loads the posts a world has, and matching them in memory adds little. Stemming would also hide the question of what counts as "finding" a word from the researcher.
- **Trigram matching (`pg_trgm`).** It finds near misses such as typos. The same costs as full-text search, and a study can't say what a participant who typed "sale" was shown if the answer depends on a fuzzy score. Prefix matching on words is easy to explain in a methods section.
- **Search inside the feed's SQL query.** The feed filters in code, not in SQL, so this would only be a second filter.
- **A separate list of searchable posts.** It would go stale as posts are removed, banned and scheduled.
- **Keeping queries in a table for recent searches.** A second place to delete on withdrawal.
- **Search always on.** It would change studies that have already run and that deliberately had a box that did nothing.

## Consequences

- Search can't show a participant anything the feed wouldn't, because it is the feed with one more test. A change to what the feed hides changes search with it.
- Search cost grows with the posts a participant can see, since each search filters all of them. The plan is to check on a large world (the load-test world) in staging that a search answers in under 500 ms. If it doesn't, an index is the next step, and it would have to keep the same rules.
- No migration. The old API runs unchanged while a deploy finishes.
- A study can turn search off for one condition, and that condition's participants get a box that is only for show, which a study can use as a control.
- The search box is only for show when `search` is off. The `decor` feature's description says so.
- Comments and reposts can't be found. A study that needs that has to wait.
- Short video has no search box, so search can't be reached there yet. On a phone, a layout with no Explore page and no box in its top bar has no way in either. Both need their own design.
- Results aren't ranked by match, so a post that matches strongly can sit below one that matches weakly if the ranker puts it there.
