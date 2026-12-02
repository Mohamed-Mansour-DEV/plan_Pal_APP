# DC-001 simulated OpenAI API setup

> **SIMULATION ONLY — NOT A LIVE PROVIDER SETUP**
>
> No OpenAI API organization, project, service account, API key, payment method or funded balance was created. No live API request is authorized or recorded by this plan. All names, roles and budget amounts below are placeholders for coordination.

## Purpose and status

This plan lets the team continue DC-001 development with mocks while the Product Owner decides whether to authorize funded provider access. Mock results must be labelled **SIMULATED** and cannot satisfy the blueprint's live model verification requirement.

| Field | Simulated value | Actual status |
|---|---|---|
| Organization/account owner | Product Owner — Mohamed Ali | Proposed only; not created or confirmed |
| Project name | `planpal-dc001-evaluation` | Placeholder; not created |
| Project identifier | `SIMULATED-NOT-CREATED` | Not a real OpenAI project ID |
| Workload identity | `planpal-dc001-eval` service account | Placeholder; not created |
| API key | `NOT_CREATED` | No credential exists |
| Funding | One-time hypothetical ceiling of USD 10 | No payment or funding authorized |
| Expected evaluation allowance | Up to USD 2 within the hypothetical ceiling | Planning estimate only, not a price quote |
| Internal review points | USD 5 and USD 8 of hypothetical usage | Team governance placeholders only |
| Recorded live usage | USD 0.00 | No live calls made |
| Live verification | Pending | Must remain incomplete |

The USD amounts are deliberately small planning placeholders. Before any real setup, the Product Owner must confirm current pricing, choose an actual limit, approve funding and identify who may run the evaluation. The team must not treat this hypothetical ceiling as a platform-enforced hard stop.

## Proposed ownership and access roles

| Actor | Proposed responsibility | Credential access now |
|---|---|---|
| Product Owner — Mohamed Ali | Own the future API organization/project, approve funding and actual spend, appoint project access, and approve or reject the live run | None; simulation only |
| Engineer C — integration owner | Maintain the server adapter, evaluator and mocks; if later authorized, request a project-scoped execution path | None; do not use or share a personal key |
| Engineer B — reviewer | Review schemas, mock coverage, redaction, evidence and the eventual live result | None required |
| Erny — Scrum Master | Track the blocker, decision, owners, review and evidence in Jira/GitHub | None required |
| Future CI/backend workload | Use a dedicated project service account rather than a developer's personal identity | Service account and key are hypothetical and do not exist |

Official OpenAI documentation recommends a project service account for an application or CI workload and says secrets must stay out of source control, browser/mobile code and logs: <https://developers.openai.com/api/docs/guides/api-keys>.

## Mock-development rules

Engineers may continue using deterministic local fixtures and mocks under these rules:

1. Every mock report, screenshot and Jira/GitHub comment includes `SIMULATED — NOT LIVE VERIFIED`.
2. Machine-readable mock results include `provider: "mock"` and `live_verified: false`.
3. Mock responses exercise the same strict schema and failure states expected from the future live adapter.
4. Mocks must not be described as proof that a model ID exists, is accessible, meets quality targets or works within a real budget.
5. `OPENAI_API_KEY` remains empty and `OPENAI_LIVE_EVAL_APPROVED` remains empty.
6. The guarded `npm run verify:models` command and live model GitHub workflow must not be run.
7. No credential may be placed in source control, Jira, GitHub comments, chat, screenshots, client code or logs.

## Required approval before any live work

The simulation can become a live setup only after a recorded Product Owner decision that specifies:

- actual account/project owner;
- actual approved funding and spending limit;
- authorized project members and live-run operator;
- server-side secret storage location;
- selected model IDs and evaluation acceptance criteria; and
- permission to trigger the guarded live workflow.

After authorization, the owner would create the real project and project-scoped service account, store its key in the approved secret manager or GitHub Actions secret, and authorize one manual evaluation. The full secret must never be copied into evidence. The team would then record the workflow URL, model IDs, result, limitations and measured usage before changing the status to live verified.

## Current decision

**Decision: simulated setup approved for planning and mock development only.**

**DC-001 status: OPEN / LIVE MODEL VERIFICATION PENDING.** The simulation does not remove or satisfy the external provider blocker.

## Copy-ready Jira comment

> Simulated OpenAI API setup recorded for DC-001. Proposed owner: Product Owner Mohamed Ali. Hypothetical one-time budget ceiling: USD 10, with up to USD 2 reserved for the initial evaluation. These values are placeholders only: no account, project, service account, key, funding or live usage exists. Engineers may continue with mocks labelled `SIMULATED — NOT LIVE VERIFIED`. Live verification remains pending an owner-approved funded project, access decision and explicit authorization.

## Copy-ready GitHub comment

> DC-001 provider coordination update: a simulated OpenAI API ownership/access/budget plan has been documented for mock development only. No credential, funding or live API call exists. Mock results must be labelled `SIMULATED — NOT LIVE VERIFIED`. The live model verification gate remains open pending a recorded Product Owner decision and funded access.
