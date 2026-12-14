# 130. Settings pages

## Context

ADR 105 gave every kind of site one settings page, with six lines that were only for show: Privacy and security, Notifications, Appearance, Languages, Accessibility, and Help. Pressing one said it wasn't available. Real platforms lay out their settings differently from each other, and a participant who opens Notifications expects switches, not a notice. Dominic wanted a settings page on every kind of site that "feels like the real settings you would find on these platforms" (the site pages design note, 2026-12-09). This is step 3 of that design, after search (ADR 128) and written pages (ADR 129).

A setting a participant can change raises two problems. If it really changed the site, they'd leave their condition. And if it changes nothing, they have to be told so afterwards, or they leave believing they turned something off.

Dominic confirmed four calls on 2026-12-13: a YAML file per settings page and per condition, not one `settings.yaml`; no new switch; a missing debrief stops a save, rather than warning; and with `sitePages` on, a layout's settings pages replace ADR 105's six lines for show, and are hidden in Site pages, not in the list of things for show.

## Decision

**A settings layout for each kind of site.** This reverses ADR 105's one list. Each kind of site has its own title for the settings page and its own sections, with a line for each settings page (`SETTINGS_LAYOUT` in `packages/core/src/settings-pages.ts`):

| Kind        | Page title            | Sections and their pages                                                                                                                            |
| ----------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| classic     | Settings & privacy    | Audience and visibility: `audience`. Your activity: `activity`. Notifications: `notifications`. Preferences: `display`, `language`                  |
| short-posts | Settings              | No heading: `account`, `privacy-safety`, `notifications`, `display` ("Accessibility, display and languages")                                        |
| photo       | Settings and activity | Who can see your content: `account-privacy`, `close-friends`. How others can interact with you: `hidden-words`. How you use {site}: `notifications` |
| forum       | Settings              | Account: `account`. Preferences: `feed-preferences`, `notifications`. Privacy: `privacy-safety`                                                     |
| live        | Settings              | No heading: `account`, `notifications`, `privacy-safety`, `chat-settings`                                                                           |
| short-video | Settings and privacy  | Account: `account`, `account-privacy`. Content and display: `notifications`, `feed-preferences`, `display`                                          |
| video       | Settings              | No heading: `account`, `notifications`, `playback`, `privacy-safety`                                                                                |

The real lines from ADR 105 stay at the top: Edit profile, Saved posts, the rules, the mod log, terms and privacy. Under the sections come Help, still only for show, and the About line from ADR 129. With `sitePages` on, these settings pages take the place of ADR 105's six lines for show, even in a condition that hides every settings page: the page keeps its kind of site's title, and shows only the real lines, Help and About. A researcher hides one in the builder's Site pages section, not in the list of things for show, which then leaves out the five lines settings pages replace and keeps only Help.

**No new switch.** Settings pages come with `sitePages` (ADR 129). A study with it on gets them the next time it's saved as a version. They sit under the `decor` feature, as written pages do: with `decor` off in a condition, that condition has none, and its settings page shows only the real lines. They're on by default, and each one can be hidden, in every condition or one. The `decor` feature's version went from 3 to 4, because its settings page now opens settings pages.

**One YAML file per page and per condition.** A settings page is `site-pages/<page>.yaml`, and one condition's is `site-pages/<page>.<condition>.yaml`, beside the written pages' `.md` files. Its keys share one namespace with written pages, so none repeats a written page's key. A file has an optional `title`, an optional `hide: true`, and `groups`. Each group has an optional `title` and its `settings`. Each setting has a `key`, a `label`, an optional `hint`, and exactly one of `switch` (on or off to start) and `choice` (a list, with an optional `default`, otherwise the first). A file with only `hide: true` needs nothing else. Saving a version writes this kind of site's title for the page into a study's own file that has none, as ADR 129 does for written pages, so the version never reads a title from code. Loading a study warns about a settings page that isn't hidden and has no settings, since participants would open an empty page, and about a written page named for a settings page, such as `notifications.md` for something the study added: the written page is shown instead of the settings page. The limits are 10 groups, 20 settings in a group, 80 characters for a label, 160 for a hint, and 2 to 8 choices of up to 60 characters. A setting's key is used once on a page.

**Choices change nothing.** A participant's choice is remembered and shown when they come back. It changes nothing else on the site, for ADR 105's reason: a participant who changes how their site looks or what reaches them has left their condition. The defaults are generic and plainly made up, and none says anything about collecting, sharing or selling data.

**One table, plus an event.** `PUT /site/{page}/settings/{setting}` takes the new value. The API keeps it in `site_setting_choices`, one row per participant, page and setting, and records `site_page.setting_changed` with the old and new value, in the same transaction. Nothing is written when the value didn't change. A switch's value is `true` or `false`, and a choice's is its words. A choice is kept by its words, so `{site}` isn't filled in choice options, only in titles, labels and hints. A setting with no row, or with a stored value its page no longer offers, has the page's default. On the page, a setting waits for its change to save before it can change again, so two quick changes can't reach the API out of order and leave a different value saved than the one shown. The table goes when its participant does, so a withdrawal needs nothing more.

**The debrief, copied at save.** When a participant can change a setting, Truman adds a paragraph: "Some settings on {site}, such as {settings}, were part of the study and didn't change anything on the site, for you or anyone else." `{settings}` is the titles of the settings pages that participant's condition had, such as "Notifications and Display". Saving a version copies this wording into `site-pages/debrief.md`, like the other defaults, and a team can reword it there or per condition (`site-pages/debrief.<condition>.md`). A version with no debrief file shows none: it never falls back to wording in code. The paragraph goes at the end of the last `page` step after the feed. If there's none, it goes in the message of the first `exit` step after the feed that doesn't redirect; an exit that redirects shows nothing. One function, `debriefPlace` in `packages/core/src/settings-pages.ts`, says where, for the API that shows it, the check on saving, and the builder's note. The debrief can't be hidden. Only `debriefInSurvey`, a setting in `study.yaml` saying where the study's survey tells participants instead, removes it.

**A missing debrief stops saving.** `validateStudy` refuses a study whose participants can change settings, with no page step after the feed, an exit that redirects, and no `debriefInSurvey`. That one check covers `pnpm study validate`, imports, and saving a version in the builder. The builder warns about it on the Site pages page before anyone tries to save.

**The export.** `site_settings.csv` lists, for each participant, every setting on every settings page their condition had: its final value, `changed` (`true` if they ever changed it, even back to the default, and `false` for a default they never touched), and when it last changed. It's there only when the study has settings pages. It reads `site_setting_choices`, not the event log, since the table is written in the same transaction as its event. Every change is also in `events.csv`.

**In the builder.** Site pages has a Settings group, with an editor for each page's groups and settings, Default or Changed, by condition, and hide. A setting's key can't be changed once it's saved, because choices are remembered by key. The Debrief is listed with them, with a box for `debriefInSurvey`.

## Alternatives considered

- **Settings that really change the site,** such as dark mode or turning notifications off. A participant who changes their site has left their condition (ADR 105). A study chooses those things for its conditions (ADR 76).
- **One `settings.yaml` for every settings page,** as the design note first sketched. One file is harder to edit and diff, conditions would need a second layer of keys inside it, and it wouldn't match written pages, which are a file per page and condition (ADR 129).
- **Events alone, with no table.** The page has to show a participant's choice when they come back, and the export needs final values. Both would mean replaying every change, on each page load and for each export.
- **A warning instead of an error for a missing debrief.** Then a study could run with fake settings that nobody is ever told about, which the design note names as a failure. The fix is small: a page step after the feed, or `debriefInSurvey`.
- **A new switch, apart from `sitePages`.** One more thing for a researcher to learn and to turn on. A saved version never changes (ADR 13), so a study with `sitePages` on gets settings pages only from its next saved version, as it got written pages.

## Consequences

- A study that had `sitePages` on before this step gets settings pages, and the debrief, at its next save. If it has settings to change and nowhere to show the debrief, that save is refused until it gets a page step after the feed or `debriefInSurvey`.
- A study that counted presses on ADR 105's six lines (`decor.pressed`, keys starting `settings-`) no longer gets them with `sitePages` on, except Help. Those six are still there with `sitePages` off.
- During a deploy, the old API refuses a builder save of the study section that includes `debriefInSurvey`, because its schema is strict and doesn't know the field. It works once the deploy finishes (ADR 86).
- In a settings file, a value that starts with `{site}` must be quoted, as in `label: "{site} tips"`, because YAML reads `{` as the start of a map.
- Ad preferences is step 5 of the design, with ads, and preview pages (Marketplace, Video and the like) are step 4. Neither is in this step.
