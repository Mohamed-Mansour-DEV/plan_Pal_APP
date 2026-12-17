# Claims checklist (no unimplemented claims)

Every sentence in `metadata/en-US.md` maps to a row here. Status values:
VERIFIED = seen working on the release candidate; MERGED = in main, not yet seen
on the candidate; BRANCH = exists in code on an unmerged or unreleased branch; BLOCKED = needs
something that does not exist yet. Nothing is VERIFIED today, because no
release candidate exists (DC-042 not done).

| Listing claim | Source in repo | Status |
|---|---|---|
| Four groups: Do first, Schedule, Handle quickly, Consider later | `docs/design/tokens.json` quadrant labels; plan screen (DC-035/036) | BRANCH |
| Today screen shows what needs attention | `app/(tabs)/index.tsx` (DC-037, PR #50) | BRANCH |
| Plain-words command, proposed change, nothing saved until Confirm | `app/command.tsx`, `src/features/command/` (DC-037) | BRANCH |
| Out-of-date suggestion asks to start again | `apps/mobile/src/features/api/errors.ts` (`STALE_PROPOSAL`, `EXPIRED_PROPOSAL`) (DC-037) | BRANCH |
| Delete account from Settings | DC-040 (PR #47, merged into main): "Delete account" section in Settings | MERGED |
| Data export | no export code or screen found in #47, #48 or main (review of PR #58) | BLOCKED, removed from listing until a ticket ships it |
| AI suggestions used only after consent, every suggestion reviewed before save | DC-041 consent (PR #48); confirm step (DC-037) | BRANCH |
| Light and dark appearance | `apps/mobile/app.config.ts` (`userInterfaceStyle: 'automatic'`), `apps/mobile/src/theme/useTheme.ts`, `docs/design/tokens.json` | BRANCH |
| Larger text sizes supported | no device run yet | BLOCKED (owner device check), removed from listing until checked |
| Voice commands (optional paragraph) | DC-038 (PR #46) | BRANCH, live service NOT RUN |

Re-check rule: before submission the owner deletes or softens any row not
VERIFIED. If a row stays BLOCKED, its sentence is removed from the listing.
