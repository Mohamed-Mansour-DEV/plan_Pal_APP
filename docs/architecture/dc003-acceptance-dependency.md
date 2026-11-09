# DC-003 acceptance sequencing — shared decision required

Status: proposed, not accepted. Decision owners: Product Owner and reviewer A with affected implementers. No product rule or acceptance threshold is changed by this note.

The supplied Execution Blueprint's DC-003 criteria require: “Account A CRUD succeeds; B cannot access A resource IDs through any route”. Its outcome includes owned profile, tasks, plans and commands. The same source assigns GET/PATCH profile to DC-007 and task/list CRUD to DC-008, both depending on DC-003. Planning and command execution are further downstream tickets (DC-016/DC-017 and DC-021/DC-022). Closing DC-003 solely on production CRUD therefore depends on features that themselves wait for DC-003.

The actual local route registry contains the identity session endpoint, but none of the 35 DC-002 product operations. Remote heads checked on 8 November 2026 contain no newer shared application baseline than the recorded DC-001/DC-002 branches. The two-owner PostgreSQL fixture tests use explicitly labeled test handlers to verify the production security hooks. They are not deployed CRUD implementations or independently verified Supabase accounts.

Proposed sequencing: review the DC-003 identity module and managed-auth evidence now; keep the real two-account product CRUD acceptance gate open and link it to the downstream domain integrations. Once those routes exist, run Account A create/read/update/delete and Account B guessed-ID, nested-reference, filter, stale-session and command/plan-path rejection checks against the real application. Only the Product Owner/reviewer can record agreement on how that gate maps to ticket transitions. Until then DC-003 is not marked Done.

This is a decision request prepared locally, not an approved shared decision. No Jira/GitHub comment, task transition, invitation, or publication has been made. The user's local-only instruction also defers the source's PR completion-evidence requirement.

Reproduce the registry audit:

```text
node --import tsx scripts/identity/audit-acceptance.mjs
```

Exit 2 means that the acceptance dependencies are still open. It is not a passing acceptance test. Read `docs/evidence/dc003/acceptance-audit.json` together with the local test report and managed-provider evidence.
