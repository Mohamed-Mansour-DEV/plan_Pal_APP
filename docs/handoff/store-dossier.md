# DC-034 store dossier: current state

The full dossier is DC-043 (owner A), which is **not started**. This file lists which store materials exist, which are missing, and who supplies each one.

**Nothing has been submitted to Apple or Google, and nothing has been approved or published.**

## Present (with evidence)

| Item | Evidence | Limit |
|---|---|---|
| iOS privacy manifest values and required-reason APIs | `docs/architecture/sdk-privacy-inventory.md` §3 (DC-041 branch; hash in manifest) | Generated from code. Xcode privacy report not run (needs macOS or EAS). |
| SDK and data-flow inventory | same file, §1–2 | Native app sends data only to Supabase Auth and the Plan Pal API |
| App Store "App Privacy" and Play "Data safety" answers | same file, §5 | Drafted. **Submission is an owner action.** The Play deletion answer depends on DC-040. |
| Account deletion paths (in-app and public `/delete-account`) | `docs/architecture/account-erasure.md` (DC-040 branch) | Needs a public domain, mail relay and Supabase secret key (owner) |
| AI consent notice `ai-sharing-2026-12-v1` | DC-041 handoff | Open PR #48 |

## Missing

| Item | Needed for | Ticket / supplier |
|---|---|---|
| App icon, splash, store screenshots from the real build | Listing | DC-043 (A), after DC-037 and DC-042 |
| English name, subtitle and descriptions with no unimplemented claims | Listing | DC-043 |
| Support, privacy-policy and deletion URLs that open | Listing, review | Owner domain; privacy policy naming Supabase and OpenAI (DC-041 owner item) |
| Review account and reviewer instructions (login, AI, voice, planning) | App review | DC-043. AI and voice need a funded key. |
| Signed IPA and AAB, build numbers, symbols | Upload | DC-042 (C). Owner signing. |
| Bundle ID, package name, EAS project, developer accounts | Signing | Owner |
| Advertising and subscription declarations | Required by blueprint Sections 19–21 | **No ticket.** The current inventory says "no advertising SDK, no tracking". Adding ads changes these answers. |

## Separate states

Each state is reached separately, and none has been reached:

1. Engineering-ready
2. Store-submitted
3. Store-approved
4. Publicly live

Store approval is external and cannot be guaranteed.
