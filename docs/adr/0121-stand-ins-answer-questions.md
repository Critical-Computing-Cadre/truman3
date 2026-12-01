# 121. Stand-ins are asked a study's questions in a simulated world

## Context

A simulated world (ADR 116) rehearses a study with stand-ins playing the participants, and decided that what a study does to each participant isn't part of it: a beat with `per: participant` never runs for a seat. The norms tipping study asks every participant a daily question about what they think the community's norms are, and its simulated runs need the same measure from stand-ins, taken the same way.

## Decision

- **Only questions, only for stand-ins, only in simulated worlds.** An `ask` beat that runs once for each participant also runs for each stand-in seat. Every other per-participant beat still skips seats, residents are never asked, and worlds on the real time are unchanged.
- **Asking.** When a simulated world's clock moves, after the world's own catch-up it catches up as each stand-in that isn't paused or removed, so its timed questions come due at their times. A question that follows something a stand-in did comes due as it would for a participant. A run for one person is decided as that person's seat when they're a stand-in, and a paused or removed seat is treated as someone who's left.
- **Answering.** Two catalog entries use the participants' own routes, so the same checks apply:
  - `read_questions` (a look) lists what's open;
  - `answer_question` (class `answer`) takes `{ question, answers }`.
    Answering another seat's question is refused like any act on something a seat can't see.
- **The record keeps a stand-in's answers** in `question.answered`. A participant's never leave, as ADR 111 decided.
- **`answers.csv` names a stand-in** in a new `seat` column, and leaves `participant_id` empty.

## Alternatives considered

- **The Long Commons asks its own minds outside Truman.** Nothing to build here, but the answers of people and of stand-ins would come from two places, in two formats, and one measure would be taken two ways.
- **Every per-participant beat runs for stand-ins.** Stand-ins would meet the study exactly as people do, but the cast would then act once per stand-in, which changes the community a simulated world rehearses.

## Consequences

- A stand-in that doesn't answer leaves its question open, as a participant who doesn't answer does. `answers.csv` says so in `status`.
- Each clock move catches up once more for each stand-in. That's a few small queries per stand-in, on a simulation copy only.
