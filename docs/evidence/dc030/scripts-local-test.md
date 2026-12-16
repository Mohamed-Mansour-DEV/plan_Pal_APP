# Local script test, 2026-12-16
PostgreSQL 16, throwaway two-table fixture (not the app schema).
- backup + restore-verify: PASS, 2 tables match
- altered fingerprint: FAIL as expected (exit 1)
- corrupted dump: FAIL as expected (exit 1)
- unreachable database: backup exits non-zero
- no leftover restore databases
- smoke.sh: rejects non-https URL; NOT tested against a live service
The rollback steps in the runbook have NOT been rehearsed.
