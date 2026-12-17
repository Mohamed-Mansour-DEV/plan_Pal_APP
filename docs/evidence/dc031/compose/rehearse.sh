#!/usr/bin/env bash
# DC-031 local rehearsal of the DC-030 staging stack. Prints steps and results, never the env values.
export MSYS_NO_PATHCONV=1
cd <repo>
S=<scratch>
dc() { docker compose -p planpal-dc031 -f compose.staging.yaml -f $S/compose/override.yaml --env-file $S/compose/env "$@"; }
step() { echo; echo "== $(date -u +%H:%M:%SZ) $*"; }
step "commit $(git rev-parse HEAD)"
step "build (at the commit)"; t=$(date +%s); dc build > $S/compose/build2.log 2>&1; echo "build exit=$? secs=$(( $(date +%s)-t ))"
step "up -d (fresh volumes)"; t=$(date +%s); dc up -d 2>&1 | tail -3; echo "up exit=${PIPESTATUS[0]}"
for i in $(seq 1 60); do st=$(dc ps --format '{{.Service}}={{.Health}}' 2>/dev/null | tr '\n' ' '); case "$st" in *api=healthy*) break;; esac; sleep 2; done
echo "after $(( $(date +%s)-t ))s: $st"
dc ps -a --format '{{.Service}} {{.State}} {{.Status}}'
step "migrate logs"; dc logs migrate 2>&1 | tail -5
sleep 3
docker cp planpal-dc031-web-1:/data/caddy/pki/authorities/local/root.crt $S/compose/caddy-root.crt >/dev/null 2>&1; echo "caddy local root copied: $?"
step "smoke.sh https://localhost:8443"; env -u MSYS_NO_PATHCONV PATH="<scratch>/compose/bin:$PATH" bash infra/scripts/smoke.sh https://localhost:8443; echo "smoke exit=$?"
step "extra HTTPS checks"
for p in / /tasks /api/v1/tasks; do echo "$p -> $($S/compose/bin/curl -sS -o NUL -w '%{http_code}' https://localhost:8443$p)"; done
echo "foreign origin /api/v1/tasks -> $($S/compose/bin/curl -sS -H 'Origin: https://evil.example' -o NUL -w '%{http_code}' https://localhost:8443/api/v1/tasks)"
echo "error body: $($S/compose/bin/curl -sS https://localhost:8443/api/v1/tasks)"
echo "api access log line: $(dc logs api 2>&1 | grep -o '{"at".*' | tail -1)"
step "second migrate run (idempotent)"; dc run --rm migrate 2>&1 | tail -2; echo "migrate exit=${PIPESTATUS[0]}"
step "seed a profile and a task directly (sign-in needs a real Supabase project, not available)"
OWNER=6f1c2c9e-5d0a-4c11-9a3e-0d3103100031
dc exec -T postgres sh -c 'psql -X -q -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<SQL
INSERT INTO user_profiles(owner_id) VALUES ('$OWNER');
INSERT INTO tasks(owner_id, list_id, title, duration_minutes) SELECT '$OWNER', id, 'DC-031 persistence probe', 30 FROM task_lists WHERE owner_id='$OWNER' AND is_inbox;
SELECT 'tasks for probe owner: ' || count(*) FROM tasks WHERE owner_id='$OWNER';
SQL
echo "seed exit=$?"
step "restart api and postgres"; dc restart api postgres 2>&1 | tail -2; sleep 8
for i in $(seq 1 60); do st=$(dc ps --format '{{.Service}}={{.Health}}' | tr '\n' ' '); case "$st" in *api=healthy*postgres=healthy*|*postgres=healthy*api=healthy*) break;; esac; sleep 2; done; echo "$st"
dc exec -T postgres sh -c 'psql -X -q -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT '"'"'after restart: '"'"' || count(*) FROM tasks WHERE title='"'"'DC-031 persistence probe'"'"'"'
echo "ready after restart -> $($S/compose/bin/curl -sS -o NUL -w '%{http_code}' https://localhost:8443/health/ready)"
step "backup (runbook section 5)"; B=dc031-$(date +%Y%m%d-%H%M%S); mkdir -p backups
dc run --rm --user "$(id -u):$(id -g)" ops /scripts/backup.sh /backups/$B 2>&1 | tail -3; echo "backup exit=${PIPESTATUS[0]}"
ls -la backups/$B 2>&1 | tail -4
step "restore-verify (runbook section 6)"; dc run --rm --user "$(id -u):$(id -g)" ops /scripts/restore-verify.sh /backups/$B 2>&1 | tail -5; echo "restore-verify exit=${PIPESTATUS[0]}"
step "negative: corrupted dump must fail"; cp -r backups/$B backups/$B-bad; printf 'x' >> backups/$B-bad/db.dump
dc run --rm --user "$(id -u):$(id -g)" ops /scripts/restore-verify.sh /backups/$B-bad 2>&1 | tail -2; echo "restore-verify(corrupt) exit=${PIPESTATUS[0]} (non-zero expected)"
dc --profile ops stop restore-db 2>&1 | tail -1
step "teardown (down -v, remove local backups)"; dc --profile ops down -v 2>&1 | tail -2; rm -rf backups
echo REHEARSAL-DONE
