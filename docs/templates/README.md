# Templates for a study's site

A study's site can have its own **terms of service** and **privacy policy**, as real platforms do, so it seems more believable. Set them in `study.yaml`, and copy these to start:

```yaml
site:
  name: Commons
  terms: pages/terms.md
  privacy: pages/privacy.md
```

They show as links at the bottom of every page (ADR 67). Change the site's name and addresses to the study's.

**These are part of the study's fiction.** They aren't the real terms of the research, which belong in the consent page and the debriefing, approved by your ethics board. If the fake terms say anything about data that differs from what really happens, say so in the debriefing, and check that your board is comfortable with them.

## Written site pages

About, Help, Careers and the other controls on a study's site can open a page you write (ADR 129). Turn it on with `sitePages: true`, a key at the top level of `study.yaml`, beside `title` and `site`. (In the builder it's saved with the study section.) Off, those controls show a notice, as before.

Each page is a file in the study's `site-pages/` folder, named for the page: `about.md`, `help.md`, `careers.md`, `terms.md`, `privacy.md`. An added control (`decor.add`) names its page with `page:`, and the file is `site-pages/<that name>.md`. There are no folders inside `site-pages/`.

```text
---
title: About {site}
---

{site} is a place for ...
```

- **`title`** is the heading. Leave it out and the page gets its usual title, which is written into the version when you save it, so a later change to the usual title doesn't change a saved version.
- **`hide: true`** takes the page away, and every control that opens it. Use it with a condition's file to hide a page in one condition. Any other page needs some text after its front matter.
- **`{site}`** is filled in with the site's name, in the title and the text.
- **A condition's own wording** is a second file with the condition's key: `site-pages/about.treatment.md`. A participant in `treatment` gets that file, and everyone else gets `about.md`.
- Without a file, a page has the default wording for the kind of site, copied into the version when you save it. The default says nothing about data. A study's own `terms.md` or `privacy.md` here is used only if `site.terms` or `site.privacy` isn't set.

In the builder, the Site pages section lists each page as Default or Changed, lets you edit it for all conditions or one, hide it, or go back to the default. `pnpm study validate` warns about a misspelled name, a page that won't show, an added control with no file, and two added controls with the same name.

These pages are part of the study's fiction, like the terms above. If one says something about data that differs from what really happens, say so in the debriefing.

## Settings pages

With `sitePages: true`, the settings page is laid out as that kind of site lays out its own, with a line for each settings page, such as Notifications or Display (ADR 130). Each has switches and choices. A participant's choices are remembered and recorded, and change nothing else on the site. Which pages a kind of site has, and their keys, are in ADR 130.

A settings page is a YAML file in `site-pages/`: `notifications.yaml`, or `notifications.treatment.yaml` for one condition. Without a file, a page has the default for the kind of site, copied into the version when you save it.

```yaml
title: Notifications
hide: true # optional; hides the page in this file's condition
groups:
  - title: Push notifications # optional
    settings:
      - key: likes
        label: Likes
        hint: When someone likes your post # optional
        switch: true # a switch; the value is how it starts
      - key: who-can-message
        label: Who can message you
        choice: [Everyone, People you follow, No one]
        default: People you follow # optional; the first choice otherwise
```

- **Each setting has exactly one of `switch` and `choice`.** A key is used once on a page.
- **Limits:** keys are lowercase letters, numbers, dashes and underscores, at most 10 groups and 20 settings in a group, labels up to 80 characters and hints up to 160, and 2 to 8 choices of up to 60 characters.
- **A file with only `hide: true`** hides the page and needs nothing else.
- **`{site}`** is filled in with the site's name in titles, labels and hints, not in choices, since a choice is remembered by its words. A value that starts with `{site}` must be quoted, as in `label: "{site} tips"`, because YAML reads `{` as the start of a map.
- **Don't change a setting's key** once participants may have used it. Choices are remembered by key, so the builder doesn't let you change a saved one.

### The debrief

A participant who turned a setting off should learn that it changed nothing. So when a condition has a setting to change, Truman adds this paragraph:

> Some settings on {site}, such as {settings}, were part of the study and didn't change anything on the site, for you or anyone else.

`{settings}` is the titles of that condition's settings pages, such as "Notifications and Display". It goes at the end of the last `page` step after the feed. If there's none, it goes in the `exit` step's message, unless the exit redirects, which shows nothing. Saving a version copies the wording into `site-pages/debrief.md`. Reword it there, or in `site-pages/debrief.<condition>.md` for one condition.

The debrief can't be hidden. If your study's survey tells participants instead, say where, with `debriefInSurvey` at the top level of `study.yaml`:

```yaml
debriefInSurvey: Qualtrics, last page
```

Then Truman leaves its paragraph out. A study with settings to change, no page step after the feed, an exit that redirects, and no `debriefInSurvey` can't be saved as a version: `pnpm study validate` reports it as an error.
