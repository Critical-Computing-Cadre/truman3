# When your study needs something Truman doesn't do

Truman 3 has seven kinds of site, about 60 features a study turns on or off, and settings for most of what a study varies. Sometimes a study needs something it doesn't have: a different kind of prompt, a rule nobody has written, a look that matches a platform's. This page says what to do then, in the order to try it. [ADR 124](../adr/0124-settings-contributions-or-your-own-copy.md) has the reasons.

## 1. Look for a setting first

Most of what a study needs is a setting, and some aren't where you'd expect:

- **[FEATURES.md](../../FEATURES.md)** lists everything Truman does, with its decision record.
- **The builder's Settings page** shows every feature in the catalog, and what each condition has.
- **[Study files](https://truman-research.org/developers/study-files)** lists every setting a `study.yaml` can have.
- **Ask.** Open an [issue](https://github.com/Critical-Computing-Cadre/truman3/issues) describing what your study needs, not how to build it. There may be a way, or it may already be planned.

Everything that's a setting works on hosted Truman, at [truman-research.org](https://truman-research.org), and on a Truman you host yourself.

## 2. If other studies would use it, add it to Truman

If what you need would be useful to other studies, it belongs in Truman, as a feature that's off unless a study turns it on. Your study doesn't change anyone else's, and the next lab gets it for free.

1. **Open an issue first,** describing what the study needs and how you'd add it. Agreeing on the shape before writing code saves you rewriting it.
2. **Build it as [CONTRIBUTING.md](../../CONTRIBUTING.md) describes.** The feature is general: it has a name, a setting a study turns on, tests, and a decision record. Nothing in it is about your study.
3. **Once it's merged and released,** every study can use it, on hosted Truman too.

Some good examples of this kind: another way for a rule to decide when to ask "are you sure?", a minimum a participant has to reach before the feed step ends, or a new template.

## 3. If it's only for your study, or has to run somewhere else, run your own copy

Some studies need something no other study will, or have to run where their data agreement says, such as a university's own cloud account. Then you run a copy of Truman 3 that you change and host. The [MIT license](../../LICENSE) allows it, and everything here runs on your own servers ([Run your own](https://truman-research.org/developers/run-your-own)).

How to keep a copy healthy:

- **Fork the repository, don't download it.** A fork can take `main`'s changes. Merge `main` into it every few weeks, and before your study launches, so you get security fixes.
- **Keep your changes on top, and small.** Put each change in its own commit, with a plain message. The less you change in Truman's own files, the easier each merge from `main` is.
- **Run the tests.** `pnpm check`, `pnpm typecheck`, `pnpm test` and `pnpm test:integration` on your copy, and add tests for what you change. Truman's tests are what tell you a merge from `main` didn't break your study.
- **Write down what you changed and why,** in your fork's README, so whoever runs it next year knows.
- **Send back what turns out to be general.** When part of your change would help other studies, open an issue and contribute it, as in step 2. Each part that's merged is one less thing your fork carries.
- **Say which copy you ran** in your paper's methods: the fork and the commit. A replication bundle records the study, and the fork records the code it ran on.

A study saved on your copy, with settings Truman's `main` doesn't have, won't load on hosted Truman. The upload page says which settings it doesn't know.

An example: the UCL reply-prompt study runs on [Critical-Computing-Cadre/truman3-ucl](https://github.com/Critical-Computing-Cadre/truman3-ucl), a fork of Truman 3 with its changes in one commit. It's being tried on our staging account with made-up posts, and will then move to UCL's own AWS account, as its data agreement requires.

## What hosted Truman can't do

Hosted Truman runs many labs' studies side by side, so it runs only what's in Truman's `main`:

- **No lab code, scripts, or plugins.** They'd run beside every other lab's participants and data.
- **No style sheets of your own.** A style sheet can hide a study's consent text, or load from another server and tell it when participants are active. A theme with limited settings (colors, fonts, a logo) may come later, as a feature like any other.
- **Nothing that sends participants' data to a service the study names,** unless a feature does it with the study's settings saying so, and the lab's ethics approval covering it.

If your study needs one of these, it's a contribution (step 2) or your own copy (step 3).
