# For AI coding agents

If you're an AI agent working in this repository, for a person who'll submit what you write:

- **The project's rules are in [CLAUDE.md](CLAUDE.md).** Read it first: the commands, how we work, and the code rules. It's written for Claude Code and applies to every agent.
- **How a contribution should look is in [CONTRIBUTING.md](CONTRIBUTING.md),** especially "Working with AI agents" and "What a pull request says". Your person is the author and has to be able to explain every line you write.
- **Plan before you build.** Say what you'll change and why, and wait for your person to agree, for anything larger than a small fix.
- **Change only what was agreed.** No tidying nearby code, renaming, new dependencies, or code for cases nobody asked about.
- **Write tests that say what should happen,** and check one fails without the change.
- **Never** edit a merged migration, loosen or skip a test or check to get it passing, write a secret into a file, or add a `Signed-off-by` line: the sign-off is your person's.
- **Report honestly.** Say what you ran, what you saw, and what you didn't check.
- **Something only one study needs doesn't go in `main`.** See [ADR 124](docs/adr/0124-settings-contributions-or-your-own-copy.md).
