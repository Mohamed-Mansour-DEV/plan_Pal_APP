# DC-039 handoff: offline and reconnection behavior

Branch `ahmet-dc-039`. Owner: A. Reviewer: C. Jira: SCRUM-73.

The branch starts from `m-dc-037` (PR #50, which contains DC-036, PR #40), with `main` merged in. Until those two are merged, their commits also show in the diff against `main`. **The DC-039 work is `c3f856c` and the commits after it, except the merge `3f837d1`.**

## Behavior

| Ticket instruction | Native app | Web companion |
| --- | --- | --- |
| Honest connection state | Banner "You are offline" with what still works and a Check again button | Same, in the app shell |
| Minimal owned display data | Today's blocks and up to 30 open tasks (title, duration, due date, priority state). Never notes. | Nothing new is stored. Data already on screen stays there. |
| Stale indicator | "Saved data from 14:05. It may be out of date." | "Tasks loaded at 14:05. They may be out of date." |
| Persist text draft only | One draft (title, notes, duration) in the Keychain/Keystore | The existing draft in this tab's session storage |
| Reconnect review | "Task draft not added yet" with Review draft. Never sent by itself. | The same, after the connection returns |
| Idempotent submit | Every new task has a key. A retry uses the same key. | The same |
| Conflict prompts review | "Check your tasks first", then View tasks, Add as another task or Discard | "Check your tasks first", then Keep it as a separate task or Discard |
| Logout/deletion purge | Sign-out, account switch, rejected session and a launch without a session delete everything | Existing draft purge, covered by a new e2e test |

How the parts work:

- **Online or offline comes from real requests**, not from the radio. Any HTTP answer is online. A request without an answer is checked once with a second request before the app says offline, so one broken address cannot switch the state back and forth. While offline, the app checks again every 10 seconds.
- **An expired token is never sent.** It is refreshed first. Before this change, an expired token after a long break got a 401, which signs out and deletes the draft. When the identity provider cannot be reached, the session stays.
- **A native cold launch offline with an expired token** opens the saved data after 5 seconds. Before, it waited about 25 seconds and then showed sign-in.
- **Retry window.** The server keeps a key for at least 24 hours. A draft whose first try is older than 23 hours asks for a review instead of being sent.
- Changes, planning and commands are off while offline, and the screens say why.

## Shared changes to check

- **API and DC-002 contract:** `POST /tasks` accepts an optional `idempotency_key`. Recorded in `docs/architecture/dc002-decisions.md`. **Deploy the API before the clients:** an older API rejects the new field with 422.
- `apps/web/src/features/identity/session.ts` and `apps/mobile/src/features/identity/identity.ts`: token refresh before a request, connection reports.
- `apps/web/src/main.tsx`: queries no longer pause on the browser's own online flag.
- `RoutePage.tsx`: the `?state=offline` sample text said that changes "will sync later". Nothing does that, so the text was corrected.
- Native title limit is now 120 characters, as in the contract (it was 200; noted in the DC-037 handoff).
- No new dependency, permission, migration or visual token.

## Acceptance

| Criterion | Evidence |
| --- | --- |
| Airplane mode shows honest state | `offline-screens.test.tsx`, `offline-live.spec.ts` (simulated loss of connection) |
| No offline AI claim | Commands and planning are disabled offline (`offline-screens.test.tsx`); the web banner says that commands need a connection |
| Duplicate retry creates one task | `offline-live.spec.ts` against the built API and PostgreSQL, also after a page reload; `tests/tasks-db` |
| Account switch cannot show prior draft | `store.test.ts`, `identity/__tests__/offline.test.ts`, `task-editor.test.ts` |
| Reconnect conflict prompts review | `offline-live.spec.ts`, `offline-screens.test.tsx`, `draft.test.ts` |

## Results

Logs are in `logs/`. Windows 11, local PostgreSQL 18.

| Command | Result |
| --- | --- |
| build, typecheck, lint, `contracts:check` | pass |
| `npm test` | 738 passed, 3 skipped |
| `npm run test:contracts` | 50 passed |
| `npm run test:identity` | 72 passed |
| `npm run test:tasks:db` | 11 passed |
| `npm run test:contracts:db` | pass |
| `npm run test:integration` | 319 passed |
| `npm run test:mobile` (iOS and Android projects) | 281 passed, 3 skipped |
| `offline-live.spec.ts` | 5 passed |
| Full e2e, branch as it is | 97 passed, 1 skipped, **1 failed** (timeout) |
| Full e2e with the D31-02 fix | 98 passed, 1 skipped |
| Mutation checks | 14 of 14 caught |

**About the one failure:** `main` looks up the time zone on most API requests (D31-02). On this Windows machine that costs about 240 ms each, and under parallel tests some API requests hit the 1 second database limit and return 500. PR #44 fixes it. With only that fix added to the compiled API, all tests pass. The failed test also passed 5 of 5 times alone. The first run did not include the fix.

**After merging `main` again (`3bfb050`):** `main` now has PR #40, #44 and #48, so the fix is included. The full e2e run has no failures: 101 passed, 2 skipped ([log](logs/test-e2e-r1.log)). `npm test`: 796 passed, 3 skipped. Integration 319, mobile 297, consent-db 9 and security-db 5 also pass.

## Limits

- No physical device or emulator was used. Airplane mode, the Keychain/Keystore and process kill still need a check on a real iPhone and Android phone.
- Offline was simulated by failing requests. The identity provider was a local stand-in; live Supabase was not used.
- The web companion cannot be opened offline: there is no service worker. It handles losing the connection while it is open.
- There is one native draft at a time. Edits to existing tasks are not kept as drafts on native.
- A rejected session (401) also deletes the draft, like a sign-out.
- The Matrix and Plan are not saved on the device.

Status change and merge are left to the owner.
