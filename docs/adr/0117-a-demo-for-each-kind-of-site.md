# 117. A demo for each kind of site

## Context

The demos a server sets up for itself (ADR 78) are the example studies. Four examples have a demo, and between them they cover three kinds of site: Classic, Photo and Short posts. Forum's example puts real people together, so it has none. Short video, Video platform and Live stream have no example at all. The public site shows a picture of each kind, and Dominic asked for a demo of each one that looks real, linked from where the site describes it.

Each kind already has sample content (the starters, in `studies/starters`): a small made-up site with real photos and videos, which New study offers as "Start with sample content". Each is a whole study, with a consent step and a feed.

## Decision

- **With `DEMO_STUDIES=true`, the API also opens each kind's sample content as a demo,** the same way it opens the examples: in the Demos team, re-imported when the sample changes, visits deleted after a week.
- **A kind's demo is at `try-<kind>`,** such as `/join/try-live-stream`, named for the sample's folder. The sample's own address, such as `live-stream-starter`, is left alone.
- **Its consent page is written for a visitor.** The sample's own is a note to the researcher ("Replace this with the consent text your IRB approved"). The demo's says it's a demo, as every demo's does, and that this is the sample content for one kind of site.
- **Forum has one.** The sample puts nobody together: each visitor has a world of their own, as in the other demos.
- **The public site links each kind to its demo,** on the home page and in the guide's page on the kinds of site.

## Alternatives considered

- **A new example study for each kind that lacks one.** An example answers a research question, with conditions and a plot, and each takes days to write well. The request was to show what each kind looks like, which the samples already do.
- **Pictures or a recorded video on the site.** The site has pictures. They don't show a stream that can't be paused, or a video feed that swipes.
- **Making the demos by hand in the admin app.** As in ADR 78: they'd fall behind the samples, on each server.

## Consequences

- A server with demos has eleven, where it had four. The samples are already in the API's container, so it's no larger.
- Each start reads about 55 MB more to hash the samples' pictures and videos. As before, that's after the server is listening.
- The samples' videos are stored once more, under the Demos team: about 50 MB. The team's limit on videos is for uploads in the admin app, and doesn't apply to an import.
- A visitor can say something in the live stream demo's chat, as they can post in any demo. Only they see it, and it's deleted with their visit.
- The sample content is now something visitors see, and not only researchers starting a study. A change to a sample changes its demo at the next deploy.
- A demo's link on the public site works once a server with this change is running at the demos' address. Until then it says the study isn't found.
