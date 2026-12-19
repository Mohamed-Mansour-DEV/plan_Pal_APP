# DC-052 Production Security Evidence (partial)

**Review date:** 2026-12-17
**Disposition:** Partial. This PR records verification evidence and two Terraform assertions only. It does not add the secret scanner (that came from DC-029). Do not mark SCRUM-86 / DC-052 done; keep it open until the missing items below exist and an independent review is recorded.

**Still missing for DC-052:** a threat model, an abuse simulation, a link and token handling review, and a findings report.

## Acceptance evidence

| Requirement | Evidence and result | Status |
|---|---|---|
| Account, resource, and authentication boundaries | `tests/foundation/security-hardening.test.ts` and `tests/foundation/transcription.test.ts` passed. `npm run test:identity` passed 72 tests, including identity and revocation coverage. | Automated checks passed; queued deletion/consent boundary remains separate below. |
| Secrets absent from source and web output | `npm run security:scan` passed after merging `main`: 1072 files scanned, including 3 built web-bundle files; 0 findings (821 files before the merge). Existing `tests/foundation/security-hardening.test.ts` checks that access-log entries exclude request secrets, audio, transcript text, and provider/database messages. `tests/foundation/startup.test.ts` checks startup failures do not print secret values. | Covered for tracked text, web bundle, and tested logs. No native release artifact or deployed runtime log was available for inspection. |
| Unsigned upload access fails | `tests/foundation/transcription.test.ts` verifies a request without a bearer token receives 401 and does not call the provider. The API does not expose a direct S3 upload path. Terraform config sets all four S3 public-access-block controls, now asserted by the Terraform test. | API test passed. The Terraform test passed in CI (Infrastructure check). No live anonymous S3 probe was run (no deployed AWS access). |
| Storage encryption and access | `infra/terraform/platform/data.tf` configures encrypted RDS storage, S3 AES256 server-side encryption, and private bucket access blocks; the platform config uses managed SQS encryption. The Terraform test now asserts RDS encryption and S3 AES256 encryption as well as all four public-access-block controls. See the [DC-029 security handoff](../dc029/handoff.md) and [DC-031 security scan record](../dc031/logs/security-scan.log) for related existing evidence. | Configuration inspected; the Terraform test passed in CI (Infrastructure check). |
| Consent and deletion cannot be bypassed by queued requests | DC-040 (account erasure), DC-041 (AI consent) and DC-045 (job queue) are merged. After merging `main`: `test:deletion:db` 19 passed, `test:consent:db` 9 passed, `test:jobs:db` 31 passed. These cover job admission without current consent, cancelling queued jobs when consent is revoked, and no job starting after the account is deleted. | Verified by automated DB tests. No independent review yet. |
| Dependency scan | Root and mobile lockfiles were audited separately. Full root audit: 11 advisories (2 critical, 9 moderate), including `cross-spawn` and Vite in development dependencies. Root production-only audit: 0 advisories. Mobile full audit: 22 moderate; mobile production-only audit: 20 moderate. No dependency manifests were changed. | Scan completed; findings remain for owners to triage. |
| No unresolved critical/high exploitable boundary defect; independent review | No independent security review has been recorded for this evidence. Production dependency audit is clean at the high threshold, but the complete acceptance decision also depends on queued-work integration, artifact/runtime evidence, and reviewer findings. | **Pending.** |

## Verification run

Environment: Node `v24.23.0`, npm `11.21.3`.

| Command | Result |
|---|---|
| `npm run build` | Passed (domain, API, web, and contracts). |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed. |
| `npm run security:scan` | Passed; 821 files before and 1072 files after merging `main` (3 web-bundle files), 0 findings. |
| `npm run test:security:db`, `test:deletion:db`, `test:consent:db`, `test:jobs:db` (after merging `main`) | Passed: 5, 19, 9 and 31 tests. |
| `npm test -- --run tests/foundation/security-hardening.test.ts tests/foundation/transcription.test.ts tests/foundation/startup.test.ts tests/foundation/secret-scan.test.ts` | Passed; 4 files, 55 tests. |
| `npm run test:identity` | Passed; 6 files, 72 tests. |
| `npm run typecheck:mobile` | Passed. |
| `npm run test:mobile` | Passed; 16 suites, 115 tests passed, 3 skipped. Jest reported a worker needed force-exiting after the suites completed. |
| `npm audit --audit-level=high` | Failed threshold: 11 advisories (2 critical, 9 moderate), all found in the complete root dependency tree. |
| `npm audit --omit=dev --audit-level=high` | Passed; 0 root production advisories. |
| `npm audit --prefix apps/mobile --audit-level=high` | Completed; 22 moderate advisories, none at high or critical severity. |
| `npm audit --prefix apps/mobile --omit=dev --audit-level=high` | Completed; 20 moderate production advisories, none at high or critical severity. |

The Terraform test was not run locally (Terraform is not installed); it passed in CI (Infrastructure check). No native release package or deployed runtime log was available, and no live AWS upload-access probe was attempted.

**Follow-up needed:** the full root `npm audit` reports 2 critical advisories in development tools (`vite`, `cross-spawn`). They are not in the production tree (production audit: 0). Open a separate ticket to upgrade or accept them.

## Existing evidence

- [DC-029 security handoff](../dc029/handoff.md)
- [DC-029 secret-scan output](../dc029/logs/security-scan.log)
- [DC-029 security DB test output](../dc029/logs/test-security-db.log)
- [DC-031 secret-scan output](../dc031/logs/security-scan.log)
- [DC-036 identity handoff](../dc036/handoff.md)
