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
Plan Pal is a task planner. Tasks live in four groups: Do first, Schedule,
Handle quickly, Consider later.

1. Sign in with the review account above.
2. Planning: open the Tasks tab and add a task, open the Matrix tab to see
   the four groups, open Today and confirm the task appears. (The Plan tab is
   the calendar.)
3. AI command: on Today, tap "Type a command", type "add buy milk", review the
   proposed change, then Confirm. Nothing is saved until you confirm. Cancel
   discards it.
4. Voice (only if listed in the release notes): in the command screen, tap the
   microphone, allow microphone access, say the command, review, Confirm.
5. Account deletion: Settings, then the Delete account section.

No in-app purchases, no ads, no third-party sign-in.
Contact for review questions: <OWNER: email>
```

## Reviewer can complete login / AI / voice / planning: evidence needed

Acceptance for DC-043 needs a real run of steps 1 to 4 on the release
candidate. Not done here; see `docs/evidence/dc043/handoff.md`.
