# DC-032 usability test plan

Three people who have never used Plan Pal. One person at a time, about 30 minutes each. Results go in [usability-report.md](usability-report.md). Write only what really happened. If a session did not take place, leave its column empty.

## Before the session

- Use the branch or build named in the report, with a **new account** for each person, so onboarding is part of the test.
- Journey B needs voice and commands switched on for that account (`TRANSCRIPTION_ENABLED`, `TRANSCRIPTION_ALLOWED_OWNERS`, `COMMANDS_ENABLED`, `COMMANDS_ALLOWED_OWNERS`, a funded provider key and a working microphone). Without it, journey B cannot be run and its gate is **not passed**. A local stand-in is not accepted.
- Do not record names, e-mail addresses or private tasks. Use P1, P2 and P3.
- Ask for permission: "We test the app, not you. You can stop at any time. We write notes without your name. Your voice recording goes to OpenAI to be turned into text."

## Rules for the observer

- Read the task aloud once and give it on paper. Do not name a button or a page.
- The person may use the Help page. That counts as **no help**.
- If the person asks, say: "What would you do if I was not here?"
- Any hint about where to go or what to press counts as **helped**. Write down the hint and the minute.
- Stop a journey after 10 minutes. That counts as **not completed**.

## Journey A: classify and plan by hand (free)

Give this text:

> You have three things to do: finish a report that is due tomorrow (1 hour), revise for an exam next month (45 minutes), and sort old photos (30 minutes). You are free tomorrow from 09:00 to 13:00. Put them in the app, show which ones matter most, and make a plan for tomorrow.

If tomorrow is in the next week (a test on a Sunday), the person must find "Next week" alone.

Completed means that all of these are true, checked in the app at the end:

1. The three tasks exist, each with a duration.
2. Each task has a quadrant that the person can explain.
3. Availability for tomorrow is saved.
4. At least the report has a saved block tomorrow, added by hand or with an applied plan.

## Journey B: plan by voice (paid)

Give this text:

> Use your voice to add a task: calling the dentist, 15 minutes. Then use your voice to put it in your plan for tomorrow at 10 in the morning.

Keep tomorrow 10:00 to 10:15 free before this journey. If the plan from journey A uses it, move that block and write it down.

Completed means: the task and its block at 10:00 are saved, both started from a recording, and the person checked the preview before "Confirm". Correcting the transcript is allowed.

## Questions about explanations

Ask after the journeys. Write the answer in the person's own words, then mark it right or wrong.

1. Show a plan preview. "Why did the app choose this time for the report?" Right: the first free time that is long enough, and important or urgent tasks go first.
2. Show a task under "Not placed". "Why is this not in the plan, and what would you do?" Right: names the reason and the fix.
3. Automatic priority is **not switched on in the app**, so show these texts on paper. They are real output of the classification rules (`packages/domain/classification`) for three of the reference examples:
   - "Q1 Do first. Important because it supports one of your active goals (Task text: "assessed assignment" (title)) and it is a critical obligation ("Submit assessed assignment" (title)). Urgent: due Tue 8 Dec 2026, 23:59 (Europe/Istanbul), within 48 hours."
   - "Q3 Handle quickly. Not important: you described it as low impact ("not needed" (notes)). Urgent: due Mon 7 Dec 2026, 23:59 (Europe/Istanbul), within 48 hours."
   - "Needs clarification. Importance is unknown: no goal, responsibility or consequence was given. Urgency is unknown: no deadline or time-sensitive consequence was given. Questions: What goal or responsibility does this support? What happens if you do not do this? Is there a date by which this must be done?"

   Ask for each: "What did the app decide, and why?" and for the last one, "What does it want from you?"
4. "What was the hardest part?" and "What would you change first?"

## Gate

| Gate | Passes when |
| --- | --- |
| Journey A | At least 2 of 3 people complete it without help |
| Journey B | At least 2 of 3 people complete it without help |

If a gate does not pass, write **FAILED** in the report. Do not change the limit. Fix the high-impact problems and test again with new people.

## Severity of a finding

- **High**: a person could not finish, or finished with a wrong result and did not notice. Fix it in DC-032.
- **Medium**: a person lost time but finished alone.
- **Low**: a comment or a wish.
