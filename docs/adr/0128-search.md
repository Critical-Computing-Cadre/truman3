# 128. Search that finds what the feed would show

## Context

The search box on every site was only for show. Pressing it said "not available right now" and recorded the press (`decor.pressed`). Studies that want search, such as ones about finding information or about what people look for, had nothing to use.

A participant who searches should find only what they could already see. A post a moderator removed, a post in a condition they aren't in, a post that hasn't appeared yet, and a person who isn't in their cast must not turn up. A second set of visibility rules for search would drift from the feed's, and a mistake there would show a participant something the study hid from them.

What a participant types is their data. It has to be in the export, and withdrawal has to delete it.

## Decision

**A feature, `search`.** It can be on or off for the study, or for one condition. Off, the box is only for show, as before. It's off in every template in `packages/core/src/features/templates.ts`, so studies that already exist behave the same. It's on in every starter in `studies/starters`, and in a study started without a pack in the builder, so new studies get it.

**Posts go through the feed.** `GET /search` calls `buildFeed` with a `search` option (`surface: "search"`). The option adds one more test to the feed's own list of tests for a post, so visibility, conditions, bans, hidden posts, muting and the rest are the feed's. A post matches if its words, or its title when titles are on, match. Only posts match: comments and reposts aren't searched, and a repost of a matching post isn't a second result. A found post comes with its comments, as in the feed. A removed post leaves results, because its words are withheld from everyone but its author, and its author still finds it.

Search looks in every community the participant can see, joined or not, as they could by browsing them. The home feed shows only joined ones, so search is the one list where that differs. A community for another condition stays out, as everywhere.

Ads and the home pin still apply in results, as sponsored results do on real sites: an ad that matches is placed every so many posts, and a pinned post that matches is first.

**Matching is in memory.** `matchesSearch` in `packages/core/src/search.ts` lowercases, takes accents off, and splits on anything that isn't a letter or digit. Every word searched for has to start some word in the text, in any order. "sale" finds "Sales up" but not "Wholesale", and "cafe" finds "Café". A search is up to 100 characters. The rows are the ones `buildFeed` has already loaded, so there's no index and no migration.

**Order.** Results come out in the order the condition's ranker gives the feed (new, ranked, shuffle, and so on), so a pinned matching post is first as it would be at home. There's no ranking by how well a post matches. Match is a filter, not a score. People and communities come in the order the cast and the community list have them.

**People and communities.** People match on name, username or bio. The participant themselves, withdrawn and outside actors, and actors for other conditions are left out. Communities match on name, key or description, and only when `spaces` is on. People results include someone the participant has blocked or muted. That's deliberate: it's how search works on real sites, and the study that wants otherwise is asking about something else. The feed still leaves out a muted person's posts, and a blocked person's posts when the study's `removeBlocked` setting is on, so such a person shows under People but their posts don't show under Posts.

**Tabs.** Top, Posts, People and Communities (the last only with spaces on). Top shows the first 5 posts, the first 3 people, and all communities. The other tabs show everything found. There's no paging.

**Explore's icon.** Explore was drawn with a magnifying glass, which is now search's icon. On a phone, the search icon in the top bar would sit above an identical Explore icon in the bottom bar that does something else, and Photo's rail would show two. So where a study has search, Explore gets a compass, as photo apps draw it. Without search it keeps the magnifying glass, so launched studies look the same.

**The box in the top bar empties after a search.** The search page has its own box with the words in it. Keeping them in the top bar too meant it went on showing the first search after more were made on the search page, and on every page after.

**Hashtags.** A word starting with `#` still goes to its tag page when hashtags are on. Otherwise it's a search. That's all this version does for hashtags. There's no Hashtags tab of results.

**Recording.** `search.submitted` carries the query, the tab, and how many posts, people and communities were found. Those are totals before the caps on Top, whatever tab was open. Like the feed, search keeps a record of the posts it showed (`feed_impressions`, surface `search`), but only the posts on the tab that was open: the first 5 on Top, all of them on Posts, and none on People or Communities, where no post is shown. `buildFeed` takes a `limit` for this, and says how many there were before it. `search.result_opened` carries the query, the kind of result, and `rank`, counted from 1 within the list the result was in. On Top, posts and people rank separately. On a layout without post pages, such as the Classic starter, a post in the results has nothing to open, so there's never a `search.result_opened` of kind `post` there. Both have no class in `EVENT_CLASSES` (`null`, like `page.viewed`) and a line in the codebook.

Each submission (pressing Enter, switching tab, or clicking a recent search) puts a new id, `s`, in the address. The API uses it as the event's `clientEventId`, so refetching or reloading the page doesn't record a second `search.submitted`. Going Back to an earlier search keeps its id and isn't recorded again. A search with no `s` gets a random id.

A search in a paused or closed world is still recorded, the same as feed GETs record impressions: GETs aren't stopped by the world's state.

**Recent searches.** Whenever the page's box is empty, whether it was opened with no query or the box was cleared, the page lists the last 5 different queries, read from the participant's own `search.submitted` events. They aren't stored anywhere else. The words are only in events, and events are deleted by participant, so withdrawal deletes them and the export has them.

**Where the box is.** The top-bar box goes to the search page. On a phone, most layouts have no room for it in the top bar, so with `search` on, their phone top bar has a search button instead, which opens the search page with an empty box and the recent searches. Classic, Forum, Short posts, Photo, Video platform and Live stream all have it. Photo has no box on a wide screen either, so its rail has the button too, and Short posts' rail has it below the width where the box beside the posts fits. The Explore page also has a box when `search` is on. With `search` off, none of this is there.

## Alternatives considered

- **Postgres full-text search with a GIN index.** It would rank by match and stem words. It would also need a migration, a second place that decides what a participant can see (the SQL, beside `buildFeed`), and a way to keep per-condition and per-world rules in step. `buildFeed` already loads the posts a world has, and matching them in memory adds little. Stemming would also hide the question of what counts as "finding" a word from the researcher.
- **Trigram matching (`pg_trgm`).** It finds near misses such as typos. The same costs as full-text search, and a study can't say what a participant who typed "sale" was shown if the answer depends on a fuzzy score. Prefix matching on words is easy to explain in a methods section.
- **Search inside the feed's SQL query.** The feed filters in code, not in SQL, so this would only be a second filter.
- **A separate list of searchable posts.** It would go stale as posts are removed, banned and scheduled.
- **Keeping queries in a table for recent searches.** A second place to delete on withdrawal.
- **Search always on.** It would change studies that have already run and that deliberately had a box that did nothing.
- **Search only joined communities, like the home feed.** A participant could then never find a post in a community they can see in the list but haven't joined, which isn't how search works on real sites.
- **A Hashtags tab.** Results grouped by tag would be another list to rank and record. A `#word` already goes to its tag page, which is that list.
- **Recording every matching post as shown.** Simpler, but the record would say a participant saw posts that were never on screen, on Top beyond the first 5 and on the People and Communities tabs.

## Consequences

- Search can't show a participant anything the feed wouldn't, because it is the feed with one more test. A change to what the feed hides changes search with it.
- Search cost grows with the posts a participant can see, since each search filters all of them. The plan is to check on a large world (the load-test world) in staging that a search answers in under 500 ms. If it doesn't, an index is the next step, and it would have to keep the same rules.
- No migration. The old API runs unchanged while a deploy finishes.
- A study can turn search off for one condition, and that condition's participants get a box that is only for show, which a study can use as a control.
- The search box is only for show when `search` is off. The `decor` feature's description says so.
- Comments and reposts can't be found. A study that needs that has to wait.
- Short video has no search box or button, so search can't be reached there yet. It needs its own design.
- Results aren't ranked by match, so a post that matches strongly can sit below one that matches weakly if the ranker puts it there.
