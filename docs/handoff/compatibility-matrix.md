# DC-034 compatibility matrix

This compares the API that each native branch calls with the backend contract on `main`. Commit references are in [manifest.json](manifest.json). The endpoint lists were extracted from the source files on each branch (test files excluded) on 16 Dec 2026.

## Versions

| Component | Version | Where |
|---|---|---|
| Backend contract | `docs/architecture/api.yaml`: 35 operations, contracts package 0.1.0 | `main` `72649c3`. Unchanged on the DC-040 and DC-041 branches. |
| Database | Migrations 001–003 on `main`; 004 (account erasure) on `arda-dc-040` | `db/migrations` |
| Mobile app | `apps/mobile` 0.1.0, Expo SDK 58.1.3, React Native 0.88.2, `runtimeVersion` policy `fingerprint` | DC-035 and later branches |
| Mobile release builds | **None** | DC-042 not started |

## Endpoints called by native code vs the contract

| Native branch | Calls | In `api.yaml` on `main`? |
|---|---|---|
| `arda-dc-036` (identity) | `GET /api/v1/identity/session` | **No.** This is a local integration route on `main` (`apps/api/src/modules/identity/boundary.ts`), documented in `dc003-identity-contract.md` as outside the 35-operation contract. |
| `arda-dc-040` (erasure) | `/account/deletion` | Yes |
| `arda-dc-041` (consent) | `/consents` | Yes |
| `m-dc-037` (parity) | `/tasks`, `/tasks/{id}`, `/tasks/{id}/priority`, `/schedule`, `/plans`, `/plans/{id}/apply`, `/commands/interpret`, `/commands/{id}`, `/commands/{id}/confirm` | Yes |
| `c-dc-038` (audio) | none (audio stays on the device; no upload yet) | — |

## Compatibility rules and status

| Rule (blueprint 16.5, DC-051) | Status |
|---|---|
| Native binaries versioned separately from backend deployments | Ready in config (`version`, `versionCode`, fingerprint runtime). No release build yet. |
| Current and previous supported mobile releases keep working after a backend deploy | **Not testable.** No mobile release exists. DC-051 not started. |
| Expand/migrate/contract migrations | Migration 004 adds tables only (expand). Not yet proven against an old client. |
| Minimum-version policy and update screen | **NOT STARTED** (DC-051) |
| No native downgrade as rollback; server-side mitigation and a corrective build | Documented rule only |
| OTA updates must not bypass store review | No OTA configuration exists |

## Open points for later

1. Add `GET /api/v1/identity/session` to the contract, or record a shared decision that it stays outside it. Native identity depends on it.
2. When DC-037 to DC-041 merge, rerun the endpoint extraction against the merged tree and repeat this table.
