# 127. The admin app after a review

## Context

A review of the admin app (2026-12-08) looked at the studies list, New study, every page of the study builder, Monitor, Recruit, and Your lab, at phone, tablet, and desktop widths. The app passed the basics: nothing scrolled sideways, every field had a label, and destructive actions asked first. What it found was mostly about trust and finding your way:

- **Saving said two things.** Most builder pages save as you go and say so. Beats, Scenario tests, and Personas showed the same "Changes save as you go" beside a Save button, and nothing is kept until it's pressed. Settings saves each section with its own button, at the bottom of sections up to 2,500px tall, and nothing warned anyone leaving with unsaved edits.
- **Disabled buttons didn't say why.** On a new draft every Add button on Moderation was disabled, with the reason only in a hover tooltip, which a touchscreen or a keyboard never shows.
- **Grey text was too faint.** `stone-500` on the page's `stone-100` is 4.39:1, under the 4.5:1 that WCAG asks for.
- **Pages didn't say where they were.** Monitor and Recruit lost the study they belonged to, the builder's pages repeated the study's title in their heading and in the menu, and pages sat at three different widths and starting points.
- **The phone menu hid most of a study's pages** past the screen's edge, with no sign there were more.
- **Names collided.** The builder's "Community" page, where a model writes posts, and Spaces, which it described as communities. The menu said "Tests" for the page called "Scenario tests".
- **Your lab and the Agent page disagreed** about whether the lab could use Claude: Your lab said it used this Truman's own key when this Truman had none.

## Decision

- **Every page starts the same way** (`PageHead` in `apps/admin/src/components/PageHead.tsx`): where it is, then its name, then whether it's saved, then what it's for. Where it is is a breadcrumb: Studies › the study, with Draft or Saved as a version. The page's heading is then only its own name, "Cast" and not "Cast of …". The menu no longer repeats the study's title.
- **Each page says how it saves, truthfully.** Pages that save as they go keep `SaveStatus`. Pages with a Save button show `UnsavedStatus`: Unsaved changes, Saved, or Not saved yet while only an example is showing.
- **A page with a Save button asks before you leave with unsaved changes** (`useLeaveWarning`): the frame asks when a link in the app is followed, and the browser asks when the tab is closed or reloaded. In Settings, a section with unsaved edits keeps its Save bar at the bottom of the screen.
- **A disabled button's reason is written on the page,** next to what it's about, with a link where there's somewhere to go. Not in a `title`.
- **Text on the page's background is `stone-600` or darker** (7:1). `stone-500` is kept for text on white, such as "Click to write something".
- **On a touchscreen, checkboxes and radio buttons are 24px,** and small buttons are at least 24px tall.
- **The phone menu scrolls to the page you're on,** and fades at an edge while there's more past it.
- **Monitor, Recruit, Prolific, Simulate, and Commons show Studies › the study** above their own name.
- **Renamed:** the builder's Community page is **Written posts**, and the menu's Tests is **Scenario tests**. Spaces are described as "named places that posts belong to". Dominic chose Written posts.
- **The study card groups its buttons:** running it (Launch or Stop, Recruit) beside the version, then "Check it" and "Share it". Stop new participants is red-outlined.
- **New study keeps no default for how people are assigned,** as before, and now says to choose Blocked when unsure. Start the study stays in view at the bottom and lists what's still needed.
- **An empty draft's feed lists the first steps** (cast, posts, consent) by the names in the menu, and its next step is the primary button.
- **Settings groups the sixty features** into seven groups, with a box to find one (`apps/admin/src/feature-groups.ts`). A feature not in a group shows under Other, so adding one never hides it.
- **The API says whether this Truman has a Claude key of its own** (`hostKey` on `GET /admin/teams/{teamId}/ai`), so Your lab can say when a lab needs its own.

## Alternatives considered

- **Saving everything as you go, Settings and Beats included.** It would make saving say one thing everywhere. But a Settings section is checked as a whole before it's saved, and a half-typed YAML file can't be. Saving those on every keystroke would save broken work, or need a second, "valid so far" state.
- **One Save button for all of Settings.** Simpler to find, but two people often edit different sections of a draft, and saving them as one would overwrite each other's work.
- **Keeping the study's title in each heading.** It said which study you were in, but twice on a desktop, and it pushed the page's own name to the end. The breadcrumb says it once, on every page, phone included.
- **A "More" menu for the study card's less common buttons.** It would take up less room, but Publish and Replication bundle open dialogs, and a dialog inside a closed menu doesn't show. Groups keep every button visible.
- **Grouping features in `packages/core`.** The groups are only for showing them in Settings, so they live in the admin app, and the catalog stays a flat list.
- **Darkening `stone-500` itself, in the admin app's theme.** One line, but grey would then stop meaning lighter anywhere, and every quiet label on a white card would get heavier along with the text that was too faint.

## Consequences

- **Tests find pages by their new names:** "Written posts", "Scenario tests", and headings like "Cast" and "Settings" at level 1. Monitor's heading is "Monitor and download", and its study's title is in the breadcrumb.
- **A new builder page uses `PageHead` with `DraftCrumbs`,** and a page with a Save button uses `UnsavedStatus` and `useLeaveWarning`.
- **Leaving with unsaved changes shows the browser's own "are you sure" box.** It's the one place the admin app uses a browser dialog.
- **The browser's Back button doesn't ask.** The router's blocker (`useBlocker`) would catch it, but while one was set, even after the changes were saved, Back went to the wrong page or nowhere. The browser tests found it. Links in the app and closing the tab are covered; Back isn't. (It is since ADR 133.)
- **The guide says Written posts and Scenario tests.** Its pictures, from `docs-screenshots.spec.ts`, are not retaken here.
- **Not done:** problems in a YAML page shown against their line, since the checks don't give line numbers yet.
