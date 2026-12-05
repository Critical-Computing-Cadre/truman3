# How Truman 3 is developed and tested

How a change gets from an idea to hosted Truman, and what checks it on the way. The numbers are as of **2026-12-04**, counted from the repository.

## The model in one paragraph

Every change is a pull request with a plain-language summary and a note of how it was tested. CI runs the whole test suite on it. A choice someone might later question is written down as a decision record. A merge deploys to staging automatically, and production waits for a person to approve it. Database changes only ever add things, so a deploy never has to stop the service.

## Tests

| Suite             | What it covers                                                                                       | How many                       | Command                 |
| ----------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------- |
| Checks            | Formatting and lint, with Biome                                                                      | Every file                     | `pnpm check`            |
| Types             | TypeScript's type checker, over every package                                                        | Every package                  | `pnpm typecheck`        |
| Unit tests        | Pure logic: study validation, feed assembly, schemas, the writer, and components                     | 1,019 tests in 90 files        | `pnpm test`             |
| Integration tests | The API against a real Postgres and real file storage, each file in its own throwaway database       | 1,113 tests in 92 files        | `pnpm test:integration` |
| Browser tests     | Playwright drives a real browser through whole studies and the admin app, at phone and desktop sizes | 184 tests in 42 files, 128 run | `pnpm test:e2e`         |
| Built apps        | The same browser tests against production builds of the apps                                         | The same                       | `pnpm test:e2e:built`   |
| Container         | Builds the API's container image and proves it starts and answers, with the limited database login   | One script                     | `pnpm check:container`  |
| Scenario tests    | Each reference study's own tests: "a participant does this, then that should happen"                 | 4 studies                      | `pnpm study test`       |

A few things about how the tests are written:

- **Integration and browser tests connect as the limited database login** production uses, not as the owner. Something that only works with more rights fails there.
- **The database has rules of its own,** tested directly: the event log can only be added to, a saved study version can't change, and deleting a participant's data goes through one function.
- **Time is under test.** Participant routes ask the API's clock, so a test can move a participant three days into a study.
- **AI features are tested with a stand-in model,** so tests are repeatable and cost nothing. They have not all been run against a real model. Where that's so, the pull request says it.
- **Every pull request says what wasn't tested,** as well as what was.
- **Some pure logic has property tests,** in files named `*.property.test.ts` (ADR 118). fast-check makes up hundreds of inputs and checks something that has to hold for all of them, such as a post's pieces putting its text back together, or each block of participants holding every condition in proportion to its weight. They run with the unit tests.
- **Browser tests are counted across two sizes.** A test that only needs one size skips the other, which is why 128 of the 184 run.

## Continuous integration

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs on every pull request:

| Job           | What it does                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `checks`      | Installs from the lockfile, then checks, types, unit tests, a build of every app, and a synth of the infrastructure code with no AWS credentials |
| `container`   | Builds the API's container and runs it the way production does                                                                                   |
| `integration` | Starts Postgres and storage, runs the migrations, runs the integration tests, then starts the API and checks it's ready                          |
| `e2e`         | The browser tests, in six jobs: three shards against the apps as developed, three against production builds                                      |

A pull request that only changes documentation runs `checks` and skips the other three: the formatter in `checks` reads Markdown, and the rest test code. A merge into `main` runs `checks` again on the merged code, unless it only changed documentation.

`main` takes changes only through a pull request, and only once `sign-off` has passed (a ruleset in the repository's settings). `checks` runs on every pull request so that it can be required in the same way.

Two more workflows run beside it:

- [`dco.yml`](../.github/workflows/dco.yml) checks that every commit in a pull request is signed off ([CONTRIBUTING.md](../CONTRIBUTING.md), "Sign your work"). It runs on documentation changes too.
- [`scorecard.yml`](../.github/workflows/scorecard.yml) runs [OpenSSF Scorecard](https://scorecard.dev) on each merge and once a week. It grades how the repository is run, such as pinned dependencies and token permissions, and publishes the score.
- [`codeql.yml`](../.github/workflows/codeql.yml) is GitHub's code scanning. It reads the TypeScript and the workflows for known kinds of security mistake, on every pull request, each merge, and once a week.
- [`release.yml`](../.github/workflows/release.yml) attaches a list of dependencies to each release, and publishes the API's container with a signed statement of where it was built. See [Releases](#releases).

Every workflow starts with no permissions, or read-only ones, and a job asks for what it needs.

## Deploys

[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml), described in [ADR 88](adr/0088-deploys-from-github.md) and [cloud.md](cloud.md):

1. **A merge into `main` deploys staging,** after the quick checks pass on the merged code.
2. **Production waits for a person,** who approves the run in GitHub. Only the newest merge that deploys can be approved, so production can't be put back by approving an old run. A docs-only merge after it doesn't get in the way.
3. **GitHub holds no AWS keys.** Each job proves to AWS which repository and environment it's running in, and gets a short-lived role for that stage only. A pull request can't deploy, and neither can a fork.
4. **A deploy that would widen access is refused in CI.** Changes to permissions or network rules need a person at a terminal, who reads the difference first.
5. **The database is updated by the deploy,** before the new API starts. Migrations only add things ([ADR 86](adr/0086-a-deploy-updates-the-database-itself.md)), so the old API keeps working on the new tables while the new one starts. There are 95 migrations, and the rule is that one is never edited after it's merged.
6. **Backups** are automatic, kept 7 days on staging and 30 on production, and a restore has been checked on both ([restoring.md](guides/restoring.md)).

## Decision records

A choice someone might later question gets a short record in [`docs/adr`](adr): the context, the decision, the alternatives considered, and the consequences. There are 125. They're written with the change that makes the decision, in the same pull request, and they aren't rewritten afterwards: a later change of mind gets a new record that says so.

## Dependencies

- **Installed from a lockfile,** in CI and in the container build.
- **New dependencies have to be at least two weeks old** when they're added, so a package published and pulled within days never gets in.
- **Install scripts are off,** since they can run anything (`pnpm-workspace.yaml`).
- **Added when something needs them,** not in advance.
- **Updates are proposed by Dependabot,** once a week, as a few grouped pull requests: for the workspace, the phone app, the container's base image, the images local development uses, and the workflows' actions ([`dependabot.yml`](../.github/dependabot.yml)). It waits two weeks after an update comes out, the same rule. A fix for a known vulnerability doesn't wait. It doesn't propose major versions, such as Node 24 to 26: those are a person's decision, changed everywhere at once with the whole test suite on them. For the phone app it proposes security fixes only, since Expo decides which versions of its packages go together.
- **Actions and the base image are pinned.** A workflow names each action by its commit, and the Dockerfile names Node's image by its digest, so a tag that's moved can't change what runs.

## Releases

Hosted Truman runs `main`, a merge at a time, after approval. Tagged releases are for people who run their own, and for citing a fixed version:

- **A release is a tag on `main`,** with notes in [CHANGELOG.md](../CHANGELOG.md) and on GitHub Releases.
- **[FEATURES.md](../FEATURES.md) is updated with it,** so the list of what Truman does is dated to a release.
- **Each release has a software bill of materials (SBOM) attached:** every dependency and its version, in CycloneDX format, one file for the workspace and one for the phone app. They're read from the lockfiles when the release is published.
- **Each release publishes the API's container,** as `ghcr.io/critical-computing-cadre/truman3:<tag>`, for x86 and ARM ([ADR 109](adr/0109-a-published-signed-image.md)). GitHub signs a statement of which repository, workflow, and commit built it, which is SLSA Build Level 2. The statement is attached to the release, and anyone can check an image against it: `gh attestation verify oci://ghcr.io/critical-computing-cadre/truman3:<tag> --repo Critical-Computing-Cadre/truman3`.
- **Saved studies outlive releases.** A study version records the layout and feature versions it was built with, and a launched layout is never changed, so a study replicated later looks as it did.

## Security

- **Problems are reported privately** ([SECURITY.md](../SECURITY.md)).
- **GitHub's secret scanning and push protection are on** for the repository, and so is private vulnerability reporting.
- **Code scanning** (CodeQL) and **Dependabot alerts** are on, and findings show under the repository's Security tab.
- **Secrets never go in the repository.** Local settings are in `.env`, which isn't committed, and hosted Truman's are in AWS Secrets Manager.

## Who does the work

Truman 3 has one maintainer, who reviews and merges every change ([GOVERNANCE.md](../GOVERNANCE.md)). Much of the code was written with an AI coding assistant under his review, which commits record in a `Co-Authored-By` line. That's a reason the habits above are strict: tests for every behavior, a written reason for every choice, and a plain summary of every change, so the project can be followed by people who weren't there.
