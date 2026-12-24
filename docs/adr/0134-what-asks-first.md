# 134. What asks before it's done

## Context

ADR 133 made Suspend and Take down ask first, as Stop new participants did, and left the admin app's other buttons for later. Many acted on one press: removing a lab's member or its Claude key, revoking a commons grant or an agent's token, deleting a participant's photo, and sending a reminder to everyone due one.

Asking about everything is no answer. People stop reading a box they see all day.

## Decision

**A button asks first when either is true:**

- **someone else would feel it,** such as a participant, a labmate, or something outside Truman that's in use
- **it can't be put back from the same page**

The box (`ConfirmDialog`, and `ConfirmButton` for the usual case) says what will happen, including what isn't obvious, such as posts already scheduled still appearing after a grant is revoked. Its button is red, or blue when what it does is wanted and only needs a second look (`tone`).

These ask since this ADR:

| Page                | What asks                                                                |
| ------------------- | ------------------------------------------------------------------------ |
| Your lab            | Remove a member, Leave, Remove key, and an owner changing their own role |
| Access for agents   | Revoke                                                                   |
| Commons             | Revoke a grant, Remove an outside account                                |
| Monitor             | Remove a photo, Take out a post, Skip a day of a live community          |
| Recruit on Prolific | Send reminders now, Disconnect                                           |
| Library             | Make it public                                                           |
| Written posts       | Take out what a draft wrote                                              |

**These don't ask:**

- **Switches that go back as easily,** such as Pause all live writing, Archive, a lab's limits, another member's role, and cancelling an invitation, which can be sent again.
- **Saying yes to what the page put in front of you,** such as approving a day, a lab, or a line, or releasing a photo.
- **Skip it, for a line waiting on the Monitor page.** It can't be undone, so this breaks the rule. But a participant is waiting on the answer, and there may be many in an hour.
- **Turning reminders on.** Participants feel it, within 15 minutes, so this breaks the rule too. But it already takes two steps, ticking the box and saving, with the message in view above the button.
- **Edits to a draft,** which Recent changes can undo. Taking out a whole drafted community does ask, since Recent changes shows only the last 30.

## Alternatives considered

- **Undo, in place of asking.** Better for whoever presses, and right for drafts, which have it. Here most can't be undone: the photo is deleted, the reminder is sent, the token is only stored as a hash.
- **Asking about every change to a role.** Someone else's goes back with the same menu. Your own doesn't, since you're no longer an owner.
- **The browser's own box (`window.confirm`).** It can't show the message about to be sent, or say why something didn't work.

## Consequences

- **Reminders now stop when whoever turned them on leaves the lab.** ADR 90 and the guide said they did. Nothing checked, so someone removed from a lab went on messaging its participants. They stop too while that person can only view, or isn't connected to Prolific, and the page says they're off. Nobody gets one while the lab is suspended, since its studies wouldn't let them back in.
- **The box is drawn at the end of the page** (a React portal). Inside a `<details>` that closed on its own, it vanished and left the page waiting.
- **It can't be put away while it's working,** since that wouldn't stop anything. Offline, it says so and does nothing. The request would otherwise wait, and go by itself on reconnecting.
- A new button that fits the rule uses `ConfirmButton`.
- **Unlink, on the Prolific page, is as it was.** It's behind "Stop linking this study", which already says what happens.
- The boxes for launching, deleting a study, withdrawing someone, and paying people came first, and ask for more than a yes. They have their own code.
