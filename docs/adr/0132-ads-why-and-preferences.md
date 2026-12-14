# 132. Why am I seeing this ad, and Ad preferences

## Context

Real platforms let a person ask of an ad, "Why am I seeing this ad?", and change which ads they get. A study of ads wants that on its simulated site, and it should work the same on every kind of site that has ads. Until now an ad's label ("Sponsored", or "Ad" on a pre-roll) was text, and nothing on it could be pressed. This is step 5 of the site pages design (ADR 128 to 131), the last one.

The design note asked for "a generic default" explanation, with the study's own text for an ad that has one. Its sketch of the default was "{site} shows ads based on your activity and interests". That claims the site uses what the participant did, which is the kind of data claim Dominic ruled out for default pages on 2026-12-09 (ADR 129).

Dominic confirmed five calls on 2026-12-14. Four more rulings came while it was built, below.

## Decision

**The explanation is a written page, `ad-why`.** It's a written page like About (ADR 129), so a study rewrites it for one condition, or hides it in a condition, with no new section in the builder. An ad's own text, `adWhy` on a post and `why` on a pre-roll (1 to 500 characters, `{site}` filled in), is used for that ad in place of the page's.

**The ad's label is the control.** Posts have no general "..." menu: each layout's menu is a fixed set of buttons, and Short video has none. So the label ("Sponsored", or the study's own) becomes a button with a small info mark, on every layout and on the pre-roll, and opens a sheet. The sheet says who the ad is from, then the explanation, then a link to Ad preferences. For a sponsored post, it names the post's author as the advertiser. For a pre-roll, it's the pre-roll's `advertiser`. Pressing the label on a pre-roll pauses the ad, and its skip countdown, until the sheet closes. `preroll.watched` still reports the true played time.

**The default wording makes no claim about data.** "Businesses pay {site} to show ads, and that helps keep {site} free. You can choose topics you'd like to see fewer ads about in Ad preferences." A team that wants a targeting claim writes it, and its IRB sees it.

**Ad preferences is a settings page (ADR 130).** One group, "Topics", with eight switches, all on, such as "Food and drink" and "Travel". It's on every kind of site except Live, which has no posts and no pre-rolls. In a condition it shows only where ads can: when the `ads` feature is on there, or the condition has pre-roll ads (`conditionHasAds` in `packages/core`). As a settings page it needs no extra work for the debrief's list or the export's `site_settings.csv`, and a choice changes nothing, as in ADR 130.

**Video and Short video draw an ad label, with `sitePages` on.** Those two layouts never drew a post's ad label, so a sponsored post there looked like any other. They draw it now, but only in a version saved with this step: one with `sitePages` on and the `ad-why` page's file for everyone (`site-pages/ad-why.md`), which every such version of a kind of site with ads has, even where a condition hides the page. `/me/flow` says so in `site.adLabels`. A version saved before this step has no such file, so a study already running keeps the look its participants started with, whatever its settings.

**One event, `ad.why_opened`.** `{ ad, kind }`, where `kind` is `post` or `preroll`. For a post, `ad` is the post's ref, and the server fills it from the post, not from what the browser sent. For a pre-roll, it's the ad's `id`. It's written through `recordEvent` like the rest. It's kept only where the control is: the participant's condition has the `ad-why` page (not hidden, with ads), and they can see the ad. Otherwise the event is skipped, as other events about one thing are (ADR 11): a condition that hides `ad-why`, a post from another condition, a condition with the `ads` feature off, or a pre-roll that isn't in their condition.

**Rulings while building it.**

- **Hidden means absent.** A hidden `ad-why` isn't in `/me/flow` `site.pages`. The participant app treats "not in `site.pages`" as no control.
- **Hiding the page removes the button, even for an ad with its own text.** That's how a team runs "explanation versus none." With the page present, an ad's own text replaces the page's.
- **`ad-why` is saved into every version** of a study with `sitePages` on and a kind of site that has ads, whether or not any condition has ads yet. The check for ads is made when a participant's pages are worked out, not when the version is saved, as with other pages.
- **Feature versions go up.** `ads` goes from 1 to 2, since its label now opens a sheet, and `decor` from 5 to 6, since the settings page can now open Ad preferences.

**Saved with the study.** `posts.csv` has an `adWhy` column, and `content.ad_why` stores it (migration 0098). A pre-roll's `why` is in `study.yaml`. Both are in drafts, replication bundles, and the export (`ad_why` in `content.csv`, with a codebook line, and `ad.why_opened` in `events.csv`). An `adWhy` on a post with no `ad` is refused when the study is checked and saved, not ignored; the builder can't make one, since taking a post's ad label away clears its `adWhy` with it. Both texts are trimmed, so one that's only spaces is refused too. In the builder, a post's details show **Why this ad** only when the post has an ad label, and each pre-roll ad has **Why this ad (optional)**.

## Alternatives considered

- **A menu item on each layout** (a "Why am I seeing this ad?" entry in the "..." menu). Menus are a fixed set of buttons on each layout and Short video has none, so it would be eight separate pieces of work and one gap.
- **A field on the `ads` feature instead of a page.** The explanation would then be edited in Settings, with its own wording box, and could not be hidden in one condition or reworded for one the way every other page is. Making it a page reuses the builder's Site pages section.
- **The design's default wording,** "{site} shows ads based on your activity and interests". It's a claim about data. A study that doesn't use anyone's activity would be telling participants something false, and one that does should say so itself, in words its IRB has read.
- **Ad preferences on Live,** with nothing to set. A page with no effect on anything the participant sees would be a settings page for show with no reason to be there.

## Consequences

- A study with `sitePages` on gets `ad-why` and Ad preferences at its next saved version, as it got the other pages (ADR 129, 130). A version saved before keeps what it had: no `ad-why` control, no Ad preferences, and no new ad label on Video or Short video. The new control and label come only with a new saved version.
- A participant in a condition that hides `ad-why` has no way to ask about an ad. A condition that hides Ad preferences but not `ad-why` shows the explanation without the link, and the link never leads to a page that isn't there.
- Ad preferences is a settings page, so the debrief says its choices changed nothing. A team that edits the default explanation to say how ads are chosen should check that against what the study does.
- During a deploy, the old API doesn't know `ad.why_opened` or the `ad_why` column. It works once the deploy finishes (ADR 86).
- Step 5 completes the site pages design.
