# DC-052 Production Security Evidence

**Review date:** 2026-12-17
**Disposition:** Incomplete; do not mark accepted until the blocked items below have evidence and independent review.

## Acceptance evidence

| Requirement | Evidence and result | Status |
|---|---|---|
| Account, resource, and authentication boundaries | `tests/foundation/security-hardening.test.ts` and `tests/foundation/transcription.test.ts` passed. `npm run test:identity` passed 72 tests, including identity and revocation coverage. | Automated checks passed; queued deletion/consent boundary remains separate below. |
| Secrets absent from source and web output | `npm run security:scan` passed: 821 files scanned, including 3 built web-bundle files; 0 findings. Existing `tests/foundation/security-hardening.test.ts` checks that access-log entries exclude request secrets, audio, transcript text, and provider/database messages. `tests/foundation/startup.test.ts` checks startup failures do not print secret values. | Covered for tracked text, web bundle, and tested logs. No native release artifact or deployed runtime log was available for inspection. |
| Unsigned upload access fails | `tests/foundation/transcription.test.ts` verifies a request without a bearer token receives 401 and does not call the provider. The API does not expose a direct S3 upload path. Terraform config sets all four S3 public-access-block controls, now asserted by the Terraform test. | API test passed; Terraform test and live anonymous S3 probe were not run (Terraform CLI/deployed AWS access unavailable). |
| Storage encryption and access | `infra/terraform/platform/data.tf` configures encrypted RDS storage, S3 AES256 server-side encryption, and private bucket access blocks; the platform config uses managed SQS encryption. The Terraform test now asserts RDS encryption and S3 AES256 encryption as well as all four public-access-block controls. See the [DC-029 security handoff](../dc029/handoff.md) and [DC-031 security scan record](../dc031/logs/security-scan.log) for related existing evidence. | Configuration inspected; infrastructure tests were not executable here. |
| Consent and deletion cannot be bypassed by queued requests | This depends on the open DC-040/041/045 work (PRs #47, #48, #56). In particular, queued-job cancellation on consent revocation still needs integration after the consent gate lands. No changes were made to those PRs. | **Unverified / blocked on integration.** |
| Dependency scan | Root and mobile lockfiles were audited separately. Full root audit: 11 advisories (2 critical, 9 moderate), including `cross-spawn` and Vite in development dependencies. Root production-only audit: 0 advisories. Mobile full audit: 22 moderate; mobile production-only audit: 20 moderate. No dependency manifests were changed. | Scan completed; findings remain for owners to triage. |
| No unresolved critical/high exploitable boundary defect; independent review | No independent security review has been recorded for this evidence. Production dependency audit is clean at the high threshold, but the complete acceptance decision also depends on queued-work integration, artifact/runtime evidence, and reviewer findings. | **Pending.** |

## Verification run

Environment: Node `v24.23.0`, npm `11.21.3`.

| Command | Result |
|---|---|
| `npm run build` | Passed (domain, API, web, and contracts). |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed. |
| `npm run security:scan` | Passed; 821 files (3 web-bundle files), 0 findings. |
| `npm test -- --run tests/foundation/security-hardening.test.ts tests/foundation/transcription.test.ts tests/foundation/startup.test.ts tests/foundation/secret-scan.test.ts` | Passed; 4 files, 55 tests. |
| `npm run test:identity` | Passed; 6 files, 72 tests. |
| `npm run typecheck:mobile` | Passed. |
| `npm run test:mobile` | Passed; 16 suites, 115 tests passed, 3 skipped. Jest reported a worker needed force-exiting after the suites completed. |
| `npm audit --audit-level=high` | Failed threshold: 11 advisories (2 critical, 9 moderate), all found in the complete root dependency tree. |
| `npm audit --omit=dev --audit-level=high` | Passed; 0 root production advisories. |
| `npm audit --prefix apps/mobile --audit-level=high` | Completed; 22 moderate advisories, none at high or critical severity. |
| `npm audit --prefix apps/mobile --omit=dev --audit-level=high` | Completed; 20 moderate production advisories, none at high or critical severity. |

The database-backed `npm run test:security:db` was not run because neither `.env` nor `DATABASE_URL` is configured in this worktree. The Terraform test was not run because Terraform is not installed. No native release package or deployed runtime log was available, and no live AWS upload-access probe was attempted.

## Existing evidence

- [DC-029 security handoff](../dc029/handoff.md)
- [DC-029 secret-scan output](../dc029/logs/security-scan.log)
- [DC-029 security DB test output](../dc029/logs/test-security-db.log)
- [DC-031 secret-scan output](../dc031/logs/security-scan.log)
- [DC-036 identity handoff](../dc036/handoff.md)
