# 129. Written site pages

## Context

The About, Help, Careers and similar controls on a study's site only showed a notice saying the page wasn't available, and recorded the press (`decor.pressed`). A study about trust in a platform, or one that wants a page a participant could read, had nothing to use. Terms and privacy could be written (ADR 67), but only as one file each for everyone.

A researcher needs to write these pages, give a condition its own wording, and hide a page. A saved version has to stay the same for good (ADR 13), so a page's words can't depend on code that changes later.

## Decision

**Pages are files in the version's `pages` map.** A page is `site-pages/<page>.md`, and one for a condition is `site-pages/<page>.<condition>.md`. There's no new table. The files are saved, hashed and bundled like any other page, so a replication bundle has them. A file can start with front matter: `title` and `hide: true`. A hidden page is gone for that condition, and so is every control that opens it, including controls the study added with `decor.add`.

**A switch, `sitePages`.** It's a setting in the study section. Off, nothing changes: the controls show their notice, as they did. Saving a page doesn't turn it on, because a launched study would then change what its participants see because someone edited a draft. The builder says so when the switch is turned on or off for a study that has launched: only people who join after a version with the change is saved and launched see it.

**Defaults are copied when a version is saved.** With `sitePages` on, saving writes the catalog's default wording for each page the layout has into the version as files, and writes `title:` into any file that has none. A saved version never reads wording or titles from code, so changing the catalog later can't change a study that ran. Saving doesn't write the copies back into the draft it was saved from, but a draft made from a saved version starts with them as its own files. The builder shows a page as Default when its text equals the current default for the layout, and Changed otherwise. It decides by comparing text, since a copy can't be told from an edit. "Use the default" removes the file (the API accepts `null` for a `site-pages/` key and nothing else), and the next save copies whatever the default is then. A condition's tab falls back to All conditions when reset. The draft settings response gains `removedPages`, a key and the revision it was removed at, so a page can be written again after it's removed without being refused as stale.

**Defaults make no claims about data.** They say what a site of that kind says about itself and nothing about what is collected, kept or sold. A study writes that itself if it wants it, and it still belongs in the consent page and debriefing, as for terms and privacy (ADR 67).

**Pages that are named.** Pages work for the keys the layout has, and for any page a `decor.add` entry names. They resolve under the same rules, and an added control whose page is hidden or has no file isn't drawn. The flow gives `decor.pages` (label to page) beside `decor.add`, so a tab opened before a deploy keeps working. The decor feature's version went from 2 to 3, because it now opens pages. `{site}` is filled in the title and text of every written page, including a study's own terms and privacy. Those two files were written before pages had front matter, and one can start with a `---` rule, so their front matter is read only when every line in it is `title:` or `hide:`; otherwise the whole file is the text.

**Rules are left as they are.** There's no default page for rules, and a study with none still shows the notice. A rules page written by a study works as it did. We didn't invent rules for a site, since they'd read as the study's own.

**An About line on every settings page.** With `sitePages` on, each kind of site's settings page has an "About {site}" line that opens the About page.

**Warnings when a study is loaded.** The loader warns about a misspelled file name or condition, a page in a sub-folder (they aren't read), pages that won't show because `sitePages` is off or decor is off in every condition, a `site-pages/terms*.md` or `privacy*.md` file when `site.terms` or `site.privacy` names a page that wins instead, an added control naming a page with no file, and two added controls with the same name (the flow's `decor.pages` is keyed by name, so only one of them could open a page). A page with no text after its front matter is an error, unless it says `hide: true`, and the draft API refuses it the same way.

**Recording.** `site_page.opened` records the page and how it was opened. `site_page.left` records how long the page was on screen with the tab in front, and `scrolled`, how far down they got, from 0 to 1. Time with the tab hidden doesn't count: the timer pauses then. `site_page.left` is sent when they leave the page (the page goes away, or the browser fires `pagehide`), and a page is always left before the next one opens. A phone can kill a background tab before it's sent, so `site_page.left` can be missing. A page restored from the back-forward cache counts as a new opening. Both have no class in `EVENT_CLASSES`, and a line in the codebook.

**Biome doesn't format these files.** `biome.json` turns formatting off for `**/site-pages/**/*.md`. Biome's markdown formatter turns front matter into a heading.

## Alternatives considered

- **A table of site pages.** A second place that has to be versioned, exported, bundled and deleted. The `pages` map already is all of that.
- **Reading the defaults from code when a participant asks.** Smaller, but a catalog change would change a study that has run, and the version wouldn't say what its participants read.
- **A YAML file of all pages.** One file is hard to edit and diff when each page is prose, and conditions would need a second layer of keys.
- **Turning `sitePages` on when a page is saved.** A draft edit would change a launched study.
- **Writing a default rules page.** It would put wording about rules in front of participants that no researcher chose.
- **Matching an added control to a page by its label.** Fragile. An entry names its page.

## Consequences

- A version's pages are fixed at save. An old study keeps the wording it had, and a new save copies the current default.
- A page marked Changed in the builder keeps old wording after a layout default changes, until someone uses the default. That's deliberate: the builder can't tell an edit from a copy any other way.
- Hiding a page also removes every control that opens it, in that condition. The builder lists which controls open each page, so a researcher can see what goes.
- The builder's preview of a version, and the settings pages in the preview, still show the notice. They show pages once they use the same chrome.
