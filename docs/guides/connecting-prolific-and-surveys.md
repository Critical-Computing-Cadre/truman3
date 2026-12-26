# Connecting a study to Prolific and a survey

The goal is that participants never have to type or copy an ID. Each system passes it to the next through the link, which is one less place for someone to make a mistake.

These steps use Qualtrics and Prolific. Other survey tools work the same way if they can read a value from their link. Those products change, so **always test with their preview links before launching.**

## The quickest way: from the admin app

If your server has `TRUMAN_SECRET_KEY` set, press **Recruit** beside a study's **Launch** button on the Studies page, then choose Prolific. The same page sets a study up for CloudResearch Connect, SONA, or any other platform (ADR 98). You can:

1. **Connect your own Prolific account** with an API token, created on Prolific under Settings. Each person connects their own, so you can do exactly what your Prolific account allows.
2. **Create an unpublished draft,** with the right link and completion codes. This spends nothing. You choose the audience and publish it on Prolific. Truman never publishes.
3. **Set what you expect** before paying someone: minutes viewing posts, posts seen, and actions. Not meeting these never rejects anyone. It means a person looks at them.
4. **See submissions beside what people did here,** then approve and pay bonuses, with a confirmation first.

**People get sent back on their own.** If your exit step has no survey link, finishing sends them to Prolific with the right code, and declining consent sends them with a code asking them to return their submission. That replaces any decline message you wrote, unless you've set your own decline link.

**With a survey after Truman,** the page shows the link to paste into your survey's end, as in step 3 below. Automatic approval isn't available there, because Truman can't choose their code. Use **Select everyone who passes** instead.

**Someone with no match** has probably withdrawn or declined, since both delete their ID here. Approving them is your call.

The rest of this guide is how to do it by hand, and how to connect a survey.

## How the ID travels

```
Prolific ──► Truman 3 ──► Qualtrics ──► back to Prolific
        link         exit link     completion link
```

If your study has a pre-survey, it goes first:

```
Prolific ──► Qualtrics ──► Truman 3 ──► Qualtrics ──► back to Prolific
```

## 1. Prolific to Truman 3

In `study.yaml`:

```yaml
entry:
  idParam: PROLIFIC_PID # the name of the value in the link
  idLabel: Prolific ID # what to call it if someone has to type it
  source: prolific
```

In Prolific, under data collection:

1. Set the study URL to `https://YOUR-SITE/join/YOUR-STUDY-SLUG`.
2. Choose **I'll use URL parameters**. Prolific adds `PROLIFIC_PID` to the link for each person.

The name in `idParam` has to match the link exactly, including capital letters. If the ID isn't in the link, Truman 3 asks for it instead.

Prolific also adds `STUDY_ID` and `SESSION_ID`. Truman 3 ignores them, so they're safe to leave in or remove.

## 2. Truman 3 to Qualtrics

Put the survey link in the exit step of `study.yaml`, with `{externalId}` where the ID goes:

```yaml
flow:
  - step: feed
  - step: exit
    redirect: "https://YOUR-ORG.qualtrics.com/jfe/form/SV_XXXX?PROLIFIC_PID={externalId}&USER_ID={participantId}"
```

| In the link       | Becomes                                                       |
| ----------------- | ------------------------------------------------------------- |
| `{externalId}`    | Their recruitment ID, such as their Prolific ID               |
| `{participantId}` | The ID in your Truman 3 export, which isn't their Prolific ID |

**Include both.** The names in the link are yours to choose, but participants can see them in the address bar, so keep them neutral if your study has a cover story. `USER_ID` is what you'll use to match survey answers to study data without handling Prolific IDs. `pnpm study validate` warns you if the link passes on neither.

People see a thank-you page with a Continue button before they're sent on. To tell them a survey comes next, so they don't close the tab there, give the exit step a `message`:

```yaml
- step: exit
  redirect: "https://YOUR-ORG.qualtrics.com/jfe/form/SV_XXXX?PROLIFIC_PID={externalId}&USER_ID={participantId}"
  message: "One last step: a short survey. Click Continue to open it."
```

In Qualtrics, so the survey keeps these values:

1. Open **Survey flow**.
2. Add an **Embedded Data** element, and drag it to the very top.
3. Add two fields, named exactly `PROLIFIC_PID` and `USER_ID`. Capital letters have to match the link. Leave their values empty, set to come from the URL.
4. Save the flow.

The values are now saved with each response, and appear as columns in your data.

## 3. Qualtrics back to Prolific

So people get credit without typing a completion code:

1. In Prolific, copy the redirect link from the **Completion paths** section.
2. In Qualtrics, open the **End of Survey** element, and choose to redirect to a URL.
3. Paste in the link.

## With a pre-survey

Make the Qualtrics survey the study URL in Prolific, with `PROLIFIC_PID` saved as in step 2. Then have it send people on to Truman 3. Use this in its End of Survey redirect:

```
https://YOUR-SITE/join/YOUR-STUDY-SLUG?PROLIFIC_PID=${e://Field/PROLIFIC_PID}
```

Qualtrics fills in `${e://Field/PROLIFIC_PID}` with the saved value. Use a second survey for after Truman 3.

**Consent in this setup.** If consent is in your pre-survey, people who don't agree should end there and never reach Truman 3. Leave the `consent` step out of `study.yaml`.

## If someone doesn't consent

Ideally, people who don't consent never join. If your consent is in Truman 3 and someone declines, it's treated like a withdrawal: their data is deleted, and that ID can't enter the study again. Your codebook counts how many people declined.

They hold a place on Prolific until they return their submission, so tell them to:

```yaml
flow:
  - step: consent
    page: pages/consent.md
    declineMessage: "Thanks for considering this. Please return your submission on Prolific."
```

Use `declineRedirect` instead to send them to a link. It has to be a full `http` or `https` address, as the exit step's `redirect` does.

## Check it before launching

A study isn't open to participants until it's launched, either from the admin app or with `pnpm study launch`. Until then, the study link won't let anyone in, so use **Try as a participant** in the admin app. Test participants stay out of your exports.

Then check the whole path with real links. Launch it, but don't publish it on Prolific yet:

1. Run `pnpm study validate` and read any warnings.
2. Open your link yourself with a made-up ID: `https://YOUR-SITE/join/YOUR-STUDY-SLUG?PROLIFIC_PID=TEST123`.
3. Go through to the end. **Use a new ID each time,** because finishing locks that ID out.
4. In your Qualtrics data, confirm `TEST123` is in the `PROLIFIC_PID` column.
5. Run `pnpm study export`, and confirm that the response's `USER_ID` is in `participants.csv`.
6. Use Prolific's preview to check that its redirect works.

Before you share data: exports leave out Prolific IDs, but your survey data will now contain them. Remove that column before sharing.

## Bringing people back on later days

A study that lasts days can remind people to return, with a message to their Prolific inbox carrying their own link ([ADR 90](../adr/0090-reminders-to-come-back.md)). It's turned on under **Reminders to come back** on the admin app's **Recruit on Prolific** page, and needs the study's Prolific draft to have been made from there. The API checks every 15 minutes, and sends as whoever turned it on.

The link is the study's address with their ID in it, as Prolific's own link has. Opening it brings them back as the same person, whatever device they're on.

## Further reading

- [Prolific's Qualtrics integration guide](https://researcher-help.prolific.com/en/articles/445194-qualtrics-integration-guide)
- [Qualtrics on passing information through query strings](https://www.qualtrics.com/support/survey-platform/survey-module/survey-flow/standard-elements/passing-information-through-query-strings/)
