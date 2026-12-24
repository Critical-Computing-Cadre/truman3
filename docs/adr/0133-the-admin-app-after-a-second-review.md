# 133. The admin app after a second review

## Context

A second review of the admin app (2026-12-24) covered what the first one (ADR 127) had left out: Site pages, which was built after it, a study with posts in it on a phone, the Library, and Labs. It measured 25 views at phone, tablet, and desktop widths, and pressed the buttons. Some of what it found was ADR 127's own work falling short:

- **Suspend and Take down acted on one press.** Suspending a lab stops its studies for everyone in them.
- **The browser's Back button dropped unsaved changes.** ADR 127 left this undone, because the router's own blocker sent Back to the wrong page.
- **Moderation scrolled sideways on a phone** once there was something to moderate: a menu of posts is as wide as its longest post. The first review used an empty draft.
- **Checkboxes made 24px for touchscreens were mostly narrower.** Beside a label that wraps they were squeezed, down to 13px.
- **Site pages was a card for each of up to 18 pages,** and a preview page could say "Changed" and "The default" at once.

## Decision

- **Stop new participants, Suspend, and Take down ask first,** in a box that says what will happen (`ConfirmButton`). The button in the box is red.
- **Back and Forward ask before leaving unsaved changes** (`askBeforeBack` in `apps/admin/src/components/PageHead.tsx`). It listens for the browser's move before the router does. Staying puts the browser back where it was, and the router hears of neither move, so it can't lose its place. Signing out, and asking an agent to draft a preview page's items, ask too, since both leave the page.
- **Site pages lists a line per page,** in groups: Pages, Settings, Previews, and those the study added. Dominic chose this over keeping the cards with links to each group. What takes more than a line, such as how the debrief is shown, is inside, once it's opened.
- **A preview page's words and its items are described separately,** since they change separately.
- **Condition tabs work as tabs do:** one stop for the Tab key, and the arrow keys, Home and End move between them.
- **The frame has the page's one `<main>`.** Pages don't have their own.
- **Small actions that read as words use `btn-link`,** at least 24px tall. A one-column grid says `grid-cols-1`, so what's in it can't widen the page.
- **Placeholder text is `stone-500`** (4.79:1 on white), where the browser's own was 3.35:1.
- **A problem in a YAML file has a `line`,** as one in a sheet has a `row`: in Beats, Scenario tests and Personas, in `pnpm study validate`, and in the API.

## Alternatives considered

- **The router's blocker again.** Its next version may be fine, but it answers later, after the browser has already moved, and it's one more thing between Back and the page. Listening first is about thirty lines that the browser tests cover.
- **Keeping unsaved text in the browser, so Back loses nothing.** It would need to say whose text it is, and what to do when someone else has saved since. Asking is what links and closing the tab already do.
- **Making every button 24px on a touchscreen, with one rule.** The builder draws posts as participants see them, and the rule would have changed their buttons too, and made the marks on the timeline overlap.

## Consequences

- **Back's question is the browser's own box,** as the frame's is.
- **The marks on the feed's timeline are still 8 by 10px.** A post's Appears at field does the same job.
- **Problems that need the rest of the study to find have no line,** such as a beat by someone who isn't in the cast. They name the beat, scenario, or persona.
- **Other buttons still act on one press,** such as removing a lab's member or its Claude key, revoking a commons grant, and removing a participant's photo. `ConfirmButton` is there for them. (They ask since ADR 134.)
- **Still not checked:** a screen reader, and a real phone.
