# 131. Preview pages

## Context

Marketplace, Video, Reels, Events, Shop and the other features a site only draws for show used to say "this isn't available right now" when a participant pressed them (ADR 77). A participant who taps Marketplace on a classic site expects something for sale, not a notice, and the notice is a clue that the site isn't real. Dominic wanted these to open something that looks like the real feature, without building the feature (the site pages design note, 2026-12-09). This is step 4 of that design, after search (ADR 128), written pages (ADR 129) and settings pages (ADR 130). Ads ("Why am I seeing this ad?" and Ad preferences) are step 5.

A preview page has to hold up for a whole study. It must not name a real company. It must not become a second feed or a shop that sells things. Every press has to be recorded. And a participant's saved version must never change what it shows because someone edited wording in code.

Dominic confirmed five calls on 2026-12-14: items are a content table, not a file in the pages map; default items have no photos; default items are "by" the study's own cast; a page's look comes with the page; and which controls become preview pages (the list below).

## Decision

**Eleven preview pages.** Each control that used to say "isn't available" and now opens a page names it with `page` in the catalog of controls (`packages/core/src/features/decor.ts`). Each page has a look, fixed by the page (`PREVIEW_LOOK` in `packages/core/src/preview-pages.ts`):

| Key           | Title       | Opened from                       | Look       | Default buttons      |
| ------------- | ----------- | --------------------------------- | ---------- | -------------------- |
| `marketplace` | Marketplace | Classic: the top bar and the menu | cards      | Message seller       |
| `shop`        | Shop        | Short video: Shop                 | cards      | Buy now, Add to cart |
| `video`       | Video       | Classic: Video                    | thumbnails | Watch                |
| `reels`       | Reels       | Photo: Reels                      | thumbnails | Watch                |
| `browse`      | Browse      | Live stream: Browse               | thumbnails | Watch                |
| `esports`     | Esports     | Live stream: Esports              | thumbnails | Watch                |
| `music`       | Music       | Live stream: Music                | thumbnails | Listen               |
| `live`        | LIVE        | Short video: LIVE                 | thumbnails | Watch                |
| `shorts`      | Shorts      | Video platform: Shorts            | thumbnails | Watch                |
| `events`      | Events      | Classic: Events                   | list       | Interested, Going    |
| `lists`       | Lists       | Short posts: Lists                | list       | Follow list          |

Cards show a picture, a title and a price. Thumbnails show a picture, a title, a length and a channel. A list line shows a date, a title and a line under it. **A study changes the words, the items and the buttons, not the look.** A study that could pick a look could make Marketplace a feed, which is the thing a preview page must not be.

**Controls that keep their notice.** Memories and History stay as they were: made-up items there would claim to be the participant's own past. Forum's Answers and All are feeds, not features. Also from us, the message corners, Contacts, and the other controls in the decor catalog (`packages/core/src/features/decor.ts`) that have no `page` and open nothing, such as Feeling, Live video, Menu, See more, Locations, Language, Advertising and Cookies, also stay, as ADR 77 has them. A control keeps its notice for a second reason. If a version was saved before this step, it has no files for preview pages, and its controls say "isn't available" as they did. Only a page hidden in the participant's condition removes its control. `/me/flow` sends the app `site.pages` (shown, each with its kind) and `site.hiddenPages` (preview keys hidden in this condition); a preview key in neither isn't in the version, so the control keeps its notice. `hiddenPages` lists preview keys only.

**The page's words are a file, like a settings page.** `site-pages/<key>.yaml`, and `site-pages/<key>.<condition>.yaml` for one condition. A file has an optional `title`, an optional `hide: true`, an optional `banner` (or `null` for none), `actions` (one or two button labels) and a `notice`. The default banner is "{feature} is new, and we're still building it. Here's an early look." and the default notice is "This isn't open yet. We'll let you know when it is." Saving a version fills `{feature}` with the page's title and writes the banner into the version, and builder status compares against that filled form. `{site}` is filled in the title, banner, notice and button labels. A `.yaml` is a settings page only if its key is a settings key, and a preview page only if its key is a preview key, so no key is both. Limits: title 80 characters, banner 160, button label 24, notice 200.

**No new switch.** Preview pages come with `sitePages` (ADR 129). A study with it on gets them at its next saved version, as it got settings pages. They sit under the `decor` feature: with `decor` off in a condition, that condition has no preview pages. Hiding one in a condition hides every control that opens it there. The `decor` feature's version is now 5.

**Items are a content table, and they live in a column, not a new table.** An item is a title, a subtitle, a badge (the price on a card, the length on a thumbnail, the date on a list line), a picture, an emoji, some detail text, a seller or creator (an actor), and the conditions it shows in. The plan said this step adds no table, and it doesn't. A saved version keeps its items in a new `jsonb` column, `study_versions.preview_items` (migration 0096, default `[]`), with picture keys resolved at save, as posts' pictures are. Migration 0097 widens the check on `draft_items.kind` so a draft can hold items of the new kind `previewItem`, which is how the builder, agents and sheets edit them. Both migrations only add (ADR 86). A study writes items as `site-pages/<key>.csv` (columns `id`, `title`, `subtitle`, `badge`, `picture`, `emoji`, `detail`, `actor` as a username, and `condition`, which is empty for every condition or `|`-separated), with pictures in `media/site-pages/`. At most 60 items a page; titles up to 80 characters, subtitle and badge 40, detail 600. An item's API id is its `ref`, which is its `id` in the CSV and is used once on a page. An item with a picture that isn't in the study's media, or an actor that isn't in the cast, is an error naming the file and row. An item no condition shows (a misspelled condition) is a warning.

**Default items, copied per condition.** Each page ships twelve default items, generic and plainly made up (`packages/core/src/preview-defaults.ts`). A test checks that no default names a real company, whole words, case-sensitive. A default has an emoji and no picture: shipping a dozen photos for each of eleven pages is a lot of images to choose, license and keep, so a default item shows a large emoji on a soft tile in the site's color. A study's own items can use an emoji too, or a picture.

Saving a version copies the defaults in, so a version never reads wording from code. The rule is per condition: **for each condition in which a page shows none of the study's own items, the twelve defaults are copied in**, once, with `conditions` set to those conditions, and refs `default-1` to `default-12`. If every condition has its own items, no defaults are copied. A study that wants a condition to see nothing there hides the page in that condition. A default item is "by" a member of the study's cast who isn't a moderator and is in that condition, chosen in turn and starting over on each page; with no such cast, it has no name.

Unchanged default copies aren't the study's own. At every save, an item whose ref starts `default-` and still equals its default is dropped and the defaults are worked out again. This has three results a researcher might not expect:

- An edited default counts as the study's own and is kept. But a change to only a default's seller or conditions isn't an edit, so it is worked out again and undone. To keep such a change, change the item's ref or its words. This only comes up through files and agents; the builder doesn't list unchanged defaults for editing.
- If a later release changes a default item's wording, copies saved earlier no longer equal the new default, so they become the study's own. They keep the wording they were saved with.
- `hashStudy` hashes after the defaults are copied, as pages are, so a study's identity includes them. A study without `sitePages` hashes exactly as before.

**Pressing an item.** An item opens its own view, with the page's buttons. A button shows the page's notice and does nothing else: Marketplace never sells anything, Video never becomes a second feed. Nothing on a default page names or imitates a real company.

**What's recorded.** Two new events, sent by the app: `site_page.item_opened` (`page`, `item`, `position`) and `site_page.action_pressed` (`page`, `item`, `action` 0 or 1, `label`). `site_page.opened` and `site_page.left` (ADR 129) take `kind: "preview"`. One visit covers the page's list and any item opened from it, so `site_page.left`'s `ms` and `scrolled` cover both views together; there isn't a second `left` for the item. An item opened directly by its address, such as after reloading the page, records no `item_opened`, since the participant didn't press an item to get there. Neither new event is checked against the version's items: the codebook says what the item is, and an item the version doesn't have is a question for the analysis.

**The draft button.** On a preview page in the builder's Site pages section, **Draft items from the cover story** starts an agent run (ADR 65) with a fixed request (`previewDraftRequest` in `packages/core/src/preview-pages.ts`): twelve items that fit the study's About page, consent page and site name, added with `add_item` as kind `previewItem` for that page, plainly made up, no real brands. It then opens the draft's Agent page. The items are in the draft, to read and edit before a version is saved. The button is there only when the server can run an agent for the draft (`canRun` from `GET /admin/drafts/{id}/agent`), so without a Claude key it's absent. The design note names ADR 99; the feature it means is ADR 65's agent run.

**Bundles.** A bundle of a saved version carries items in `study.json` as `previewItem` entries, as it does every other kind, and its pictures in the bundle's media. It doesn't write `site-pages/<key>.csv`. Loading it back gives the same items. (The plan said a bundle would write the CSVs; that was wrong about how bundles work.)

**In the builder.** Each preview page is listed in Site pages as Default or Changed, with an editor for its words and items, for all conditions or one, and a hide switch. A page is Default when its `.yaml` equals the default and every item's ref starts `default-`. The builder lists only the study's own items for editing: unchanged default copies aren't shown (a researcher can open **The default items** to see what participants will see), and a researcher adds their own with **Add an item** or by uploading the CSV, which joins the sheet upload and download set. **Use the default items** removes the study's own items on a page. Items get a picture upload and an emoji.

## Alternatives considered

- **Items as a CSV in the pages map,** with the page files. Pictures need the study's media handling, uploaded and keyed at save as posts' pictures are, and the builder edits items one at a time, like posts and stories. A study still writes the CSV; the item sits in the version as data.
- **A new table for items.** A version never changes (ADR 13), so its items are as fixed as its pages and fit in a column of the version. A table would also have to follow a participant's version, and a deploy has to run on both old and new code (ADR 86). The existing content rows have an author the items don't have and no columns for them.
- **Shipped stock photos** for default items. Eleven pages of a dozen photos each to choose, license and keep, and any photo carries a look that may not fit a study. An emoji tile has none of that.
- **A look the study chooses** for each page. A study could then turn Marketplace into a feed, and the pages would stop reading as the feature each is.
- **One page that serves every feature.** One layout would look like none of the real sites, and one notice wording for every kind of site isn't the "banner and button labels the study chooses" the design asks for.
- **Defaults only on a page with no items at all.** This was the first reading. A study that wrote items for one condition would then show the others an empty page. Per condition lets a condition have its own items and the rest the defaults.
- **Letting the builder rewrite inherited defaults on the first edit.** It would put the rule in the builder, so a study written as files would behave differently from one built in the app.

## Consequences

- A study that had `sitePages` on before this step gets preview pages at its next save. Its Marketplace and the rest open a page with default items, until it adds its own.
- A saved version from before this step has no preview files. Its controls keep their notice, and a version saved after has them.
- Unchanged default copies can't be edited in the builder; a researcher adds items of their own. To change the defaults a condition sees, add an item or change a copy's ref or words.
- Default copies become the study's own if a later release changes the default wording, so they stay as they were saved.
- A seller- or conditions-only edit to a default item is undone at the next save; change its ref or its words to keep it.
- `site_page.left`'s `scrolled` covers the list and an item opened in it. An item opened by its address records no `item_opened`.
- **Known gap:** the Classic layout at phone width has no Marketplace tab or side menu, so Marketplace, Video and Events can't be reached there. The layout was already like this. A browser test of hiding on a phone passes without checking it.
- The no-brands test misses some platform names (eBay, Etsy, Craigslist and others) and the list of defaults is checked by whole word, so a new default needs a read as well as a test.
- During a deploy, the old API runs on the new tables (ADR 86), but doesn't know the `previewItem` kind. Adding preview items in the builder works once the deploy finishes.
