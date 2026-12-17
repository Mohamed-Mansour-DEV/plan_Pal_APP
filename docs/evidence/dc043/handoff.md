# DC-043 handoff: store asset and review dossier

Scope delivered: the parts that can be written without a device, a hosted
environment or a signed candidate. Everything under `release/store-assets/`.

## Delivered

- `metadata/en-US.md`: Apple and Google listing text. Character counts checked
  with `docs/evidence/dc043/check-listing.mjs` (name 8/30, subtitle 25/30, promo
  103/170, keywords 57/100, Play short 63/80, description 811/4000, What's New
  14/4000): all within limits, no banned names, no BLOCKED claims.
- `review-instructions.md`: reviewer notes and review-account template. No
  credentials in git.
- `claims-checklist.md`: maps each listing sentence to its source and status.
- `icon/icon.svg`, `icon/splash.svg`: flat sources from design tokens.
- `README.md`: screenshot plan, link table, icon export notes.

## Changes after review (ArdaFuat, PR #58)

- Removed the data-export sentence: no export code or screen exists in #47, #48 or main. Checklist marks export BLOCKED. Listing now says only that the account can be deleted from Settings.
- Added one AI-consent line (DC-041) and its checklist row; dropped "fast" and "system fonts".
- Dropped the keywords "planner" and "to-do" (conflicted with the banned-words rule).
- Reviewer steps now use real screens: Tasks, Matrix (groups), Plan is the calendar, Today "Type a command", Settings "Delete account".
- Icon: top-left square replaced by a circle so it is less like a common 2x2 grid logo.

## Changes after review round 2 (C, PR #58)

- Reviewer step 2 rewritten: on DC-037, Today lists only today's scheduled blocks, so a task added from Tasks does not appear there until it is scheduled. The step now checks the task in the Tasks list and the groups on Matrix.
- Reviewer step 3 uses the real buttons: "Interpret command", "Confirm", "Change command", "Close" (there is no "Cancel").
- Removed "support for larger text sizes" from the description: the claim is BLOCKED (no device check), the same treatment as export.
- "planner" removed from the description and the reviewer notes ("a simple task app"), so the banned-words rule holds everywhere, not only in the keywords.
- README screenshot plan: the four groups are on Matrix, not Plan (Plan is the calendar).
- Splash: top-left square replaced by a circle, matching the icon.
- Claims checklist: full path for the stale and expired messages; light and dark now cites `app.config.ts` and `useTheme.ts`.
- Added `check-listing.mjs` and its log, so the counts and word checks can be re-run.
- Open for the owner, not changed here: `#0F6CBD` (from the DC-004 tokens) is the default brand colour of Microsoft's Fluent 2 theme. With a 2x2 grid icon, it needs an owner decision under "no Microsoft trademark copying".

## NOT done (owner or other-ticket blocked)

| Acceptance item | Why not done | Needs |
|---|---|---|
| Screenshots match shipped native UI | No release candidate, no device run | DC-042 candidate + physical iOS/Android |
| All links accessible | No hosted environment (DC-044 unprovisioned); DC-040/041/032 PRs unmerged | Hosting, merged public pages |
| Reviewer can complete login/AI/voice/planning with supplied account | No account, no live services, voice NOT RUN | Owner creates account, real run |
| Dimensions rechecked in consoles | Needs App Store Connect / Play Console access | Owner |
| Icon PNG export and app.config wiring | Native-build change belongs with DC-042 | DC-042 |
| Feature demo recording | Needs device | Owner |

## Dependencies

DC-005, DC-037 (handed off, PR #50), DC-042 (To Do). The ticket should stay
open until the NOT-done rows are closed with real evidence.

## Commands run

- `node docs/evidence/dc043/check-listing.mjs`: PASS, 8 fields within limits, no banned names, no BLOCKED claims. The same check on the previous listing fails on "planner" and "larger text"; 4 deliberate errors were all caught. See `logs/check-listing.log`.
- No app code changed, so typecheck and jest are unaffected. CI runs on the PR.
