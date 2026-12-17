# Claims checklist (no unimplemented claims)

Every sentence in `metadata/en-US.md` maps to a row here. Status values:
VERIFIED = seen working on the release candidate; BRANCH = exists in code on an
unmerged or unreleased branch, not yet seen on the candidate; BLOCKED = needs
something that does not exist yet. Nothing is VERIFIED today, because no
release candidate exists (DC-042 not done).

| Listing claim | Source in repo | Status |
|---|---|---|
| Four groups: Do first, Schedule, Handle quickly, Consider later | `docs/design/tokens.json` quadrant labels; plan screen (DC-035/036) | BRANCH |
| Today screen shows what needs attention | `app/(tabs)/index.tsx` (DC-037, PR #50) | BRANCH |
| Plain-words command, proposed change, nothing saved until Confirm | `app/command.tsx`, `src/features/command/` (DC-037) | BRANCH |
| Out-of-date suggestion asks to start again | `errors.ts` STALE/EXPIRED message (DC-037) | BRANCH |
| Export data / delete account in app or on support page | DC-040 (PR #47, PR #52) | BRANCH, public page BLOCKED (no host, DC-044) |
| Privacy consent | DC-041 (PR #48) | BRANCH |
| System fonts, light and dark appearance | `docs/design/tokens.json` | BRANCH |
| Larger text sizes supported | no device run yet | BLOCKED (owner device check) |
| Voice commands (optional paragraph) | DC-038 (PR #46) | BRANCH, live service NOT RUN |

Re-check rule: before submission the owner deletes or softens any row not
VERIFIED. If a row stays BLOCKED, its sentence is removed from the listing.
