# Staging deployment and recovery (DC-030)

Status: DRAFT. Items marked TODO need the repository or a hosting decision. Nothing has been deployed.
Production promotion is done by the owner only.

## 1. Prerequisites
- TODO: hosting provider, staging domain, who holds the accounts.
- PostgreSQL client tools (`psql`, `pg_dump`, `pg_restore`), same major version as the server or newer.
- Bash (on Windows use WSL).

## 2. Secrets
Keep values in the host's secret store. Never commit them or paste them into evidence.
- `DATABASE_URL` (staging only)
- TODO: Supabase Auth settings, OpenAI key (server side only), allowed web origins; take exact names from the code.

## 3. Deploy
1. Tag the candidate: `git tag -a staging-YYYYMMDD-N -m "staging candidate" && git push origin staging-YYYYMMDD-N`
2. Back up first (section 5).
3. TODO: build command / image.
4. TODO: migration command. Record the last applied migration.
5. TODO: start / restart command.
6. `infra/scripts/smoke.sh https://<staging-domain>` (set HEALTH_PATH and READY_PATH to the real routes).
7. By hand, over HTTPS: sign in, create a task, record a voice command, restart the service, confirm the task is still there.

## 4. Clean setup check
On an empty environment, follow sections 2-3 from a fresh clone. Record every step that was missing here.

## 5. Backup
    DATABASE_URL=... infra/scripts/backup.sh backups/<new-empty-folder>
The dump contains user data: store it encrypted with restricted access, outside git.
`SCHEMAS` defaults to `public`. Set e.g. `SCHEMAS=public,app` if the app uses more.

Not covered: Supabase Auth users (separate provider backup), roles and grants, extensions
installed outside the listed schemas, file storage.

## 6. Restore rehearsal
Use a disposable PostgreSQL server, never production or live staging.
    RESTORE_ADMIN_URL=postgres://user@localhost:5432/postgres infra/scripts/restore-verify.sh backups/<folder>
It restores into a new database, compares row counts and row contents (including keys) per table,
then drops that database. Constraints are recreated by the restore, so a broken relation fails it.

## 7. Rollback and recovery
Application fault, schema unchanged: redeploy the previous tag, run smoke checks.
Bad migration or data damage:
1. Stop writes to the app.
2. Back up the damaged database (keep it for investigation).
3. Restore the last good backup into a NEW database (`createdb`, then `pg_restore --exit-on-error --no-owner`).
   For a `public` dump, first run `DROP SCHEMA public` in that new empty database.
4. Reapply grants and required extensions.
5. Point `DATABASE_URL` to it, deploy the matching tag, run smoke checks.
Writes made after the backup are lost; record the window.
Once account deletion exists (DC-040), reapply deletion records before reopening.

## 8. Evidence to record in docs/evidence/dc030
- [ ] Real staging URL, tag and commit
- [ ] Smoke output
- [ ] Clean setup result
- [ ] Restore rehearsal output
- [ ] Microphone test on the deployed origin (device, browser)
- [ ] Rollback rehearsal: date, steps, result
