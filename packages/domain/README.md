# @plan-pal/domain

Shared deterministic domain logic (no I/O, no clock, no randomness).

| Module | Ticket | Contents |
|---|---|---|
| `classification/` | DC-010 | Contextual Eisenhower policy: Execution Blueprint v1.0 Section 4 (importance 4.3, urgency 4.4, quadrant 4.5). See `docs/architecture/classification-policy.md`. |

Import from the API as `@plan-pal/domain/classification`. `npm run build --workspace @plan-pal/domain` compiles to `dist/`; the API's `prebuild`/`pretypecheck` run it automatically.
