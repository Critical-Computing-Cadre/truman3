# 118. Property tests with fast-check

## Context

Unit tests check the examples someone thought of. Some of Truman's pure logic meets inputs nobody writes down: whatever a participant types, every mix of conditions and weights a study file allows, any moment in a stream, any CSV a spreadsheet saves. A mistake there shows up for a participant or in a researcher's data, not in a test.

OpenSSF Scorecard's Fuzzing check gave the repository 0, and the OpenSSF badge's dynamic analysis criterion was unmet. Scorecard counts property tests written with fast-check as fuzzing for TypeScript.

## Decision

- **Property tests, written with fast-check, for pure logic whose inputs are open-ended.** Each states something that has to hold for every input, and fast-check tries a hundred or more made-up ones, shrinking any that fails to the smallest it can find.
- **They're files named `*.property.test.ts`, next to the code,** and run with the unit tests in `pnpm test` and CI. They take well under a second together.
- **The first ones cover** condition assignment and shuffling, splitting a post into hashtags and mentions, a stream's times, viewer counts and chat moderation, the export's guard against spreadsheet formulas, and reading a study's CSVs.
- **Generators are aimed at the cases that matter,** such as a mention ending a sentence or a random number landing exactly where one condition ends. Each test was checked by breaking the code it covers on purpose and watching it fail. Random characters alone missed four of the eight breaks.
- **fast-check is a development dependency of the workspace,** like Vitest. It's MIT licensed and needs one small package of its own.

## Alternatives considered

- **A coverage-guided fuzzer, such as Jazzer.js, on the API's routes.** It finds crashes, not wrong answers, and the routes already check every request against a schema. It also needs its own runner and a long run to find anything.
- **More example-based tests.** They'd check the inputs we think of, which is the problem.
- **Property tests everywhere.** They earn their place where inputs are open-ended and the property is easy to say. Elsewhere an example is clearer to a student reading it.

## Consequences

- Scorecard's Fuzzing check should rise from 0 at its next run, and the badge's dynamic analysis answer can say what's run.
- A failure gives a seed and the smallest input that fails, so it can be repeated (`fc.assert(..., { seed })`).
- The inputs change from run to run, so a property test can fail on a change that didn't touch its code, if it finds an old bug. That's the point, but the failure has to be read rather than rerun.
