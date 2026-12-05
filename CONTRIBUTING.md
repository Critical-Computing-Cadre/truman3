# Contributing to Truman 3

Thanks for thinking about it. Truman is research software: studies are run on it, published, and replicated, sometimes years later, by people who weren't there when it was written. So a contribution here is held to one test above the others: **could a student who joins a lab next year follow it, trust it, and change it?** Everything on this page follows from that.

The code rules and how to add a feature are in the [contributing guide](https://truman-research.org/developers/contributing) on the site. [docs/development.md](docs/development.md) has the tests, CI, and releases in full.

## Ways to help

- **Tell us what happened when you used it.** A study that didn't fit, a page that confused you, or a number that looked wrong is useful. Open an [issue](https://github.com/Critical-Computing-Cadre/truman3/issues).
- **Report a security problem privately,** as [SECURITY.md](SECURITY.md) says, and not in an issue.
- **Fix or add something,** as below.

## Before you write code

1. **Is it a setting already?** Check [FEATURES.md](FEATURES.md) and the builder's Settings page.
2. **Does it belong in Truman, or only in your study?** Truman takes features that other studies could use, off unless a study turns them on. Something only one study needs, or a study that has to run on its own servers, runs on your own copy instead. [When your study needs something Truman doesn't do](docs/guides/beyond-what-truman-does.md) explains the three ways, and [ADR 124](docs/adr/0124-settings-contributions-or-your-own-copy.md) why.
3. **For anything larger than a small fix, open an issue first.** Say what a study needs, then how you'd add it: what a study would write to turn it on, what participants would see, and what would be recorded. We agree on the shape there, before you write the code. A pull request nobody expected is the hardest kind to review, and the most likely to need rewriting.

## How a change gets in

1. **Set up** with the steps in the [README](README.md#getting-started).
2. **Make a branch.** A pull request is one change that makes sense on its own: a feature with its tests, settings, and docs, or a fix. Related small fixes found along the way can come with it. Unrelated ones go in their own.
3. **Write tests for the behavior,** as below.
4. **Record the decision.** A choice someone might later question gets a short record in [`docs/adr`](docs/adr): the context, the decision, the alternatives you considered, and the consequences. Copy the shape of a recent one.
5. **Update what readers see:** [FEATURES.md](FEATURES.md) for a new feature, the guide or docs a researcher would read, and `.env.example` for a new setting.
6. **Run the checks** before you open the pull request:

   ```
   pnpm check
   pnpm typecheck
   pnpm test
   pnpm test:integration   # needs: docker compose up --detach --wait
   pnpm test:e2e           # needs the same
   ```

7. **Open a pull request** with the description below.
8. **CI has to pass.** It runs everything above on every pull request, and builds the API's container.
9. **A maintainer reviews it,** as below, and merges it. A merge deploys to staging. Production waits for a person's approval.

## What a pull request says

The description is written for someone who wasn't there. Plain language, with these three parts:

```markdown
## What changed and why

What a study can do now that it couldn't, or what was wrong and is now right. Why it's needed:
the study or issue it's for. The decisions you made, and the ADR if there is one.

## How it was tested

The tests you added and what each shows. What you ran by hand, and what you saw: in a browser,
at phone and desktop sizes, against a real database. Screenshots for anything people see.

## Not tested

Anything you didn't or couldn't check, and why. "Nothing" is a fine answer when it's true.
```

The last part matters most. A reviewer can trust a pull request that says what it didn't check. One that claims everything was tested, when it wasn't, costs a study later.

## Tests

- **A test says what should happen, in words a researcher would recognize.** "a reply that's flagged is held, and the prompt opens" rather than "returns 409".
- **At least one test fails without your change.** Check it: undo the change, see the test fail, put it back. Say in the pull request that you did.
- **Test through the real thing.** Integration tests run the API against a real Postgres, as the limited login production uses. A test that mocks the database, or the code it's testing, doesn't show much.
- **When a test can't cover it, run it.** A browser for what participants see, a real classifier for a classifier, a container for the container. Say what you saw.
- **Don't weaken a test to make it pass,** and don't skip one. If a test is wrong, say why in the pull request and fix it.

## Working with AI agents

Much of Truman 3 was written with an AI coding assistant, Claude Code, under the maintainer's review, and you're welcome to work the same way. Agents write a lot of plausible code quickly, which is why these rules exist:

- **You're the author.** What you submit is yours, whoever or whatever typed it. Read every line before you open the pull request, and be ready to explain any of it in review.
- **Give your agent the project's rules.** [CLAUDE.md](CLAUDE.md) has the code rules and how we work, and most agents read it, or [AGENTS.md](AGENTS.md), by themselves. Point yours at this page too.
- **Agree on the shape before the agent writes code.** Open the issue first. Then have the agent plan, read the plan, and only then have it build. It's much cheaper to fix a plan than a thousand generated lines.
- **Keep it to the change you agreed.** Agents tend to tidy up nearby code, rename things, add packages, and add code for cases nobody asked about. Take those out, or put them in their own pull request.
- **Check the tests yourself.** An agent's tests often repeat what the code does rather than what should happen, so they pass whatever the code does. Make sure one fails without the change.
- **Run it yourself.** Open the page, try the study, read what was recorded. Don't take an agent's word that it works.
- **Never let an agent:** edit a migration that's been merged, turn off or loosen a check to get CI green, put a secret in a file, or skip the sign-off for you.
- **Keep private things out of prompts.** No participant data, credentials, or study materials your ethics approval or data agreement keeps private, in anything you send to a model you don't run.
- **Say so.** Add the agent's `Co-Authored-By` line to commits, as Claude Code does. In the pull request, say what the agent wrote and what you checked by hand.
- **Answer review yourself.** Having the agent make the changes a reviewer asks for is fine. The replies, and the judgement about them, are yours.

## How a pull request is reviewed

CI checks formatting, types, and every test suite. A maintainer then reads the change for what CI can't check:

- **Does it belong in Truman?** It's general, off unless a study turns it on, and has nothing about one study in it ([ADR 124](docs/adr/0124-settings-contributions-or-your-own-copy.md)).
- **Does it keep the record trustworthy?** State changes only through the API. Events written only through `recordEvent`, with new types in `packages/core/src/events.ts`. Migrations that only add. A study's saved version means the same thing next year.
- **Does it keep participants safe?** Nothing about them in logs. Their data reaches only what their study says it does. A withdrawal still deletes what they wrote.
- **Do the tests show the behavior,** and does one fail without the change?
- **Can people use it?** With a keyboard, at phone and desktop sizes, in light and dark.
- **Is it written down?** An ADR for each choice someone might question, FEATURES.md, and the docs a researcher reads.
- **Is it plain?** Boring, explicit code a newcomer can follow. No dependency or abstraction before something needs it.
- **Is the description honest** about what was and wasn't tested?

Expect questions and requests for changes. They're about the code, not you, and most pull requests go through a round or two.

## Why we work this way

- **Studies have to be replicable.** A study records the version of Truman and of each feature it ran on, so a change that alters what a feature does is a new version, and launched layouts never change. Another lab has to get the same study from the same bundle.
- **The record is the data.** Researchers publish from the event log, so it's only ever added to, through one function, and each event type is defined once.
- **People come and go.** Students graduate and labs change. The decision records and pull request descriptions are how the reasons outlast the people.
- **One person reviews everything,** for now ([GOVERNANCE.md](GOVERNANCE.md)). Small, explained, tested pull requests are what make that possible.

## Sign your work

Commits need a sign-off, which says you wrote the change or have the right to submit it under the project's license. It's the [Developer Certificate of Origin](https://developercertificate.org/), and you add it with:

```
git commit -s
```

That puts a `Signed-off-by` line with your name and email at the end of the commit message. There's no separate agreement to sign. A check on every pull request refuses a commit without it, and tells you how to add it. Commits from before the first release don't have it. The sign-off is a person's: an agent can't give it for you.

## Credit, and code from elsewhere

- Truman 3 is MIT-licensed, and contributions are accepted under the same license.
- If you bring in code from an older Truman repository, or from anywhere else, keep its copyright notices and say where it came from in the pull request.
- Keep the credit to [Truman Agents](https://github.com/Cornell-Design-AI-Group/TrumanAgents), by Qian Yang and the Cornell Design & AI Group, where its ideas are used.

## How we treat each other

See the [code of conduct](CODE_OF_CONDUCT.md).
