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
