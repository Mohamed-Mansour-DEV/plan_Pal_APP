# DC-002 contracts — review handoff

77 JSON Schemas and 35 HTTP operations cover Section 8 and its list/job/consent/deletion additions. Editable definitions: src/definitions.mjs. Generated assets: schemas/contracts.schema.json and docs/architecture/api.yaml.

Base: reviewed DC-001 commit d62968c. Contract and PostgreSQL acceptance checks pass; independent reviewer A acceptance remains pending. Original local preparation files are preserved separately.

From the root, run npm ci, npm run contracts:build, npm run contracts:check and npm run test:contracts. The existing npm workspace/lockfile and Vitest 5.1.0 are used. npm run build, npm run typecheck and npm run lint include the contract workspace. Its JavaScript typecheck checks syntax; contract correctness is covered by runtime schema/semantic tests.

Migration order: 001_dc001_baseline.sql, then 002_dc002_contract_baseline.sql. Check final upstream numbering before delivery. db/fixtures/dc002.sql contains synthetic data; never load it into production.

Once local PostgreSQL is ready, set a loopback DATABASE_URL in an untracked .env and run npm run test:contracts:db. This creates its own random empty database, invokes the unchanged DC-001 runner twice for initial application/replay, loads fixtures, verifies constraints/concurrent writes, and removes only that scratch database. CREATEDB and btree_gist permissions are required. No preparation credential file is used. The configured application database is not migrated by this test.

Schemas are contracts, not implemented/authenticated endpoints. See docs/architecture/dc002-decisions.md and docs/evidence/dc002/integration-progress.md for boundaries and current evidence.

Run npm run verify:contracts for a fresh local Git clone, locked install, build, type/syntax checks, lint, generated assets, 48 contract tests and isolated database checks. The evidence is written under docs/evidence/dc002. See handoff.md there for acceptance and review details.
