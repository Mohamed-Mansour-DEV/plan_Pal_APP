# Database migrations

Run from the repository root after PostgreSQL is healthy:

```powershell
npm run db:migrate
```

Migration files use the format `NNN_description.sql`. The runner applies unapplied files in filename order inside transactions and records their SHA-256 checksums in `schema_migrations`. Never edit a migration that has already been applied; add a new numbered migration instead.

`001_dc001_baseline.sql` creates only the conflict-safe foundation metadata table. Domain tables belong to DC-002 and later tickets and must be added through new migrations after their contracts are approved.
