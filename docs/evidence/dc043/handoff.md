# DC-043 handoff: store asset and review dossier

Scope delivered: the parts that can be written without a device, a hosted
environment or a signed candidate. Everything under `release/store-assets/`.

## Delivered

- `metadata/en-US.md`: Apple and Google listing text. Character counts checked
  with a script against the limits (name 8/30, subtitle 25/30, promo 103/170,
  keywords 57/100, Play short 63/80, description 844/4000): all within limits.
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

- Python character-count script over `metadata/en-US.md`: all fields within limits.
- No app code changed, so typecheck and jest are unaffected. CI runs on the PR.
