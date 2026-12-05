# 124. What a study needs: a setting, a contribution, or your own copy

## Context

A UCL study (December 2026) needed things Truman 3 doesn't have: a private classifier deciding when to prompt someone before their reply posts, a minimum number of replies before the feed step ends, survey links chosen by whether a prompt was shown, and a larger prompt than the "are you sure?" box. Hanjing (`hshids`) built them as one patch on `main`, with the study as a replication bundle. The bundle couldn't be loaded on hosted Truman, because hosted Truman runs `main`, which doesn't know those settings. And UCL's data agreement, and UK rules on where participants' data is kept, mean the study has to run on UCL's own AWS account anyway.

Until now nothing said what a lab should do when its study needs something Truman doesn't do. The older Truman's answer was to copy the code and change it, so every lab ended up with its own version, none of them got fixes, and nothing came back. Truman 3 also has a hosted version, where many labs' studies run side by side, which the older Truman didn't.

## Decision

There are three ways to get what a study needs, and they're tried in this order:

1. **A setting, on hosted Truman or your own.** Everything in `main` is a feature or setting a study turns on, by condition when it varies. A study that doesn't turn something on doesn't change, and neither do the templates. Hosted Truman runs only this: no lab's code, scripts, or style sheets.
2. **A contribution to `main`.** When something a study needs would be useful to other studies, it's added to `main` as a feature that's off unless a study turns it on, through a pull request, as [CONTRIBUTING.md](../../CONTRIBUTING.md) describes. Once merged and released, every study can use it, on hosted Truman too. Most of what the UCL patch adds is this kind: a classifier as another way for a rule to match, a minimum on the feed step, and exit links that depend on what happened.
3. **Your own copy, which you host.** A study that needs something divergent, or has to run where its data agreement says, runs on a copy of Truman 3 that its lab changes and hosts. The MIT license allows it, and nothing in Truman depends on hosted Truman (`GOVERNANCE.md`). The copy is a fork that follows `main`: its changes sit on top, it takes `main`'s fixes as they come, and what turns out to be general goes back as a contribution. The UCL study is the first: [Critical-Computing-Cadre/truman3-ucl](https://github.com/Critical-Computing-Cadre/truman3-ucl), to be tried on our staging account with made-up posts and then moved to UCL's.

`main` never has code for one study, such as a branch on a study's slug. A study-specific need becomes a general feature or stays in a fork.

[When your study needs something Truman doesn't do](../guides/beyond-what-truman-does.md) is the guide for labs.

## Alternatives

- **A style sheet for each lab or study on hosted Truman,** as Qualtrics allows. Wanted, but not as free CSS. A style sheet can hide the consent text or the withdraw button, and `url()` can load from another server, which tells it when participants are active. A theme of limited settings (colors, fonts, a logo, spacing) gets most of the benefit. It's left for later, as a feature like any other.
- **Add-on packages, like WordPress or Drupal plugins.** Code from many sources running beside every lab's participants on hosted Truman, with an interface Truman would have to keep stable. That's a large commitment for a small project, and the plugins of those systems are where most of their security problems come from.
- **Study code in `main`, switched on by study.** Each study adds paths nobody else uses, nobody else tests, and every later change has to keep working. `main` would grow a branch per study.
- **Run divergent studies on hosted Truman from a separate deployment per lab.** Hosting a different version of Truman for each lab multiplies what has to be deployed, watched, and kept secure. A lab that needs its own version can host it.

## Consequences

- A lab with a divergent study maintains its fork. The guide asks that it stay close to `main`, so fixes and security updates merge cleanly.
- A bundle saved on a fork with settings `main` doesn't know won't load on hosted Truman. The upload now names the settings it doesn't know, instead of saying only that they weren't understood.
- Features from a study's fork reach other studies only when someone contributes them back. The UCL patch's general parts are candidates.
- Hosted Truman's look can only vary by template and setting until a theme exists.
