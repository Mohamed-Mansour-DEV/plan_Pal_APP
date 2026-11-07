# DC-001 database verification — 7 November 2026

## Environment

- Docker Desktop engine: 29.9.2
- PostgreSQL image: `postgres:18.6-alpine3.24`
- Tested image digest: `sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`
- Container: `plan-pal-postgres-1`
- Published address: `127.0.0.1:5432`
- Health result: `healthy`
- Node.js: 24.21.0
- npm: 11.19.0

## Commands and results

| Command | Result |
|---|---|
| `docker compose --env-file .env.example up -d postgres` | Passed; network, persistent volume and container created |
| `docker compose --env-file .env.example ps` | Passed; PostgreSQL reported healthy |
| `npm run db:migrate` | Passed; applied `001_dc001_baseline.sql` |
| `npm run db:seed` | Passed; synthetic development seed completed |
| `npm run test:integration` | Passed; 1 file and 2 real PostgreSQL tests |
| Second `npm run db:migrate` | Passed; reported the migration already applied |
| Second `npm run db:seed` | Passed; repeatable seed completed without error |

## Verified behavior

- The versioned migration runner connects to real PostgreSQL and applies the baseline migration.
- A repeated migration run does not apply the same migration twice.
- The synthetic seed is repeatable.
- The integration suite sees the migration and seed records in PostgreSQL.
- API readiness returns success with a real database connection.

## Remaining DC-001 boundaries

This evidence does not complete DC-001. Real end-to-end browser testing, GitHub Actions with deliberate failing-test proof, verified provider/model configuration and final clean-checkout acceptance remain outstanding.
