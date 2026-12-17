# Reviewer instructions and review-account template

Paste the text below into App Store Connect (App Review Information) and Play
Console (App access). Fill every `<OWNER: ...>` value from the real
environment. No credentials are stored in this repository.

## Review account (owner creates; never commit the password)

- Username: `<OWNER: dedicated review account, not a personal account>`
- Password: `<OWNER: entered directly in the console, not in git>`
- Account is pre-seeded with a few tasks in each of the four groups: `<OWNER: confirm>`
- Account has AI consent already granted, or the reviewer can grant it on
  first use: `<OWNER: confirm which>`
- Account is deleted or rotated after review: `<OWNER: confirm>`

## Notes to the reviewer (text to paste)

```
Plan Pal is a simple task app. Tasks live in four groups: Do first, Schedule,
Handle quickly, Consider later.

1. Sign in with the review account above.
2. Planning: open the Tasks tab, tap "Add task" and save it; it appears in
   the Tasks list. Open the Matrix tab to see the four groups. The Plan tab
   is the calendar, and Today shows the tasks scheduled for today.
3. AI command (pending the DC-037 merge, PR #50; skip until it is in the build): on Today, tap "Type a command", type "Add a task to buy milk
   tomorrow", tap "Interpret command", review the proposed change, then tap
   "Confirm". Nothing is saved until you confirm. "Change command" lets you
   edit it; "Close" leaves without saving.
4. Voice (only if listed in the release notes): in the command screen, tap the
   microphone, allow microphone access, say the command, review, Confirm.
5. Account deletion: Settings, then the Delete account section.

No in-app purchases, no ads, no third-party sign-in.
Contact for review questions: <OWNER: email>
```

## Reviewer can complete login / AI / voice / planning: evidence needed

Acceptance for DC-043 needs a real run of steps 1 to 4 on the release
candidate. Not done here; see `docs/evidence/dc043/handoff.md`.
