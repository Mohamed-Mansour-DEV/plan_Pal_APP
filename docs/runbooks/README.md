# DC-001 database and CI runbook

Run commands from the repository root. Copy `.env.example` to `.env` for local work; `db:migrate`, `db:seed` and `test:integration` load it automatically. Never commit `.env`.

```powershell
docker compose up -d postgres
docker compose ps
npm run db:migrate
npm run db:seed
npm run test:integration
```

If a database command fails, first confirm that the container is healthy and that `DATABASE_URL` targets it. The command prints a safe operation-level failure and exits nonzero; it does not print the connection string. Migration checksum mismatches require review of the migration history—do not edit an already-applied migration to force it through.

The API keeps `/health/live` available when PostgreSQL is temporarily unavailable. `/health/ready` returns 503 until `SELECT 1` succeeds. Background PostgreSQL pool errors are handled and logged generically so connection details are not exposed and an unhandled `error` event does not terminate the process.

GitHub's `PlanPal CI` job starts a real PostgreSQL service and runs install, build, typecheck, lint, tests, migration, seed, integration and browser E2E checks. A failed check blocks completion. The deliberate failure proof is historical evidence only; do not add `[ci-failure-proof]` to ordinary commit messages.
