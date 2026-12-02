# Local infrastructure

The root `compose.yaml` defines the exact PostgreSQL service used by the DC-001 database and integration checks.

```powershell
Copy-Item .env.example .env
docker compose up -d postgres
docker compose ps
npm run db:migrate
npm run db:seed
npm run test:integration
```

Stop the container without deleting data:

```powershell
docker compose stop postgres
```

Do not delete the `planpal-postgres-data` volume during normal development. Production infrastructure, high availability, backups and secrets management are later deployment work; this Compose file is local development infrastructure only.
