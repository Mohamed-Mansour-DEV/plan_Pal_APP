/**
 * DC-074: the commercial release acceptance matrix. One row per acceptance item of DC-074, with the evidence that
 * proves it. Kinds of evidence:
 *   db      a PostgreSQL suite from package.json (`test:<name>:db`), optionally filtered by test name
 *   unit    a root vitest file (runs in `npm test`)
 *   e2e     a Playwright spec on the live stack (real API and database)
 *   mobile  a jest path in apps/mobile (runs only where the mobile dependencies are installed)
 *   gate    the DC-064 launch gate (blocker register, offer copy, ad SDKs)
 * `blockedBy` names DC-064 blockers (docs/evidence/dc064/blockers.json) that stop the item from being fully proven.
 * An item with blockers can pass its local evidence and still be NOT ACCEPTED: only owner or store evidence closes it.
 */
export const MATRIX = Object.freeze([
  {
    id: 'A-01', item: 'Free task-to-schedule journey with provider calls disabled',
    evidence: [
      { kind: 'e2e', spec: 'tests/e2e/journey-live.spec.ts', note: 'manual journey sign-in to sign-out; asserts 0 provider calls' },
      { kind: 'db', suite: 'test:budget:db', filter: 'Free', note: '10,000 Free writes over two replicas: 0 jobs, 0 ledger rows, 0 provider calls' },
    ],
    blockedBy: [],
  },
  {
    id: 'A-02', item: 'Hard budget limits under concurrency',
    evidence: [
      { kind: 'db', suite: 'test:budget:db', note: 'money, token and request ceilings; 60 parallel reservations on two replicas' },
      { kind: 'db', suite: 'test:org-budgets:db', note: 'organization per-seat and aggregate caps' },
      { kind: 'db', suite: 'test:wallet:db', filter: 'simultaneous', note: 'bought units never overdraw' },
      { kind: 'db', suite: 'test:usage:db', note: 'plan allowance metering' },
    ],
    blockedBy: ['B-9'],
  },
  {
    id: 'A-03', item: 'Paid AI and voice flows and their limits',
    evidence: [
      { kind: 'e2e', spec: 'tests/e2e/command-live.spec.ts', note: 'real API, LOCAL STAND-IN provider (not live)' },
      { kind: 'e2e', spec: 'tests/e2e/voice-live.spec.ts', note: 'real API, LOCAL STAND-IN provider (not live)' },
      { kind: 'db', suite: 'test:commands:db' },
      { kind: 'db', suite: 'test:lifecycle:db', note: 'Pro and Pro Plus, monthly and annual allowances' },
    ],
    blockedBy: ['B-15'],
  },
  {
    id: 'A-04', item: 'Single-period referral renewal',
    evidence: [
      { kind: 'db', suite: 'test:redemption:db', note: 'one billing period of the earned tier; consumed once across replicas and replays' },
      { kind: 'db', suite: 'test:referral:db' },
    ],
    blockedBy: ['B-4'],
  },
  {
    id: 'A-05', item: 'Tenant isolation',
    evidence: [
      { kind: 'db', suite: 'test:organizations:db', note: "another tenant's organization and contract answer like a missing one" },
      { kind: 'db', suite: 'test:org-budgets:db', filter: 'ANOTHER organization' },
      { kind: 'db', suite: 'test:security:db' },
      { kind: 'e2e', spec: 'tests/e2e/journey-isolation-live.spec.ts' },
    ],
    blockedBy: [],
  },
  {
    id: 'A-06', item: 'Refunds',
    evidence: [
      { kind: 'db', suite: 'test:entitlements:db', note: 'subscription refund revokes access' },
      { kind: 'db', suite: 'test:wallet:db', filter: 'refund', note: 'unused bought units revoked, used ones kept' },
      { kind: 'db', suite: 'test:templates-ownership:db', filter: 'refund' },
      { kind: 'db', suite: 'test:revenue:db', note: 'refunds reported apart from gross' },
    ],
    blockedBy: ['B-1', 'B-8'],
  },
  {
    id: 'A-07', item: 'Account restore',
    evidence: [
      { kind: 'db', suite: 'test:entitlements:db', filter: 'restore' },
      { kind: 'db', suite: 'test:templates-ownership:db', filter: 'restore' },
      { kind: 'db', suite: 'test:wallet:db', filter: 'reinstall' },
    ],
    blockedBy: ['B-2'],
  },
  {
    id: 'A-08', item: 'No ads on both paid tiers; ads generate no grants',
    evidence: [
      { kind: 'unit', file: 'tests/foundation/ads-core.test.ts', note: 'paid ad_free requests nothing; no rewarded path' },
      { kind: 'db', suite: 'test:lifecycle:db', filter: 'ad-free', note: 'Pro and Pro Plus, monthly and annual, grant ad_free' },
      { kind: 'mobile', path: 'src/features/ads', note: 'native slot rules' },
    ],
    blockedBy: ['B-6'],
  },
  {
    id: 'A-09', item: 'Billing for all tiers and periods, and packs',
    evidence: [
      { kind: 'db', suite: 'test:lifecycle:db' },
      { kind: 'db', suite: 'test:entitlements:db' },
      { kind: 'db', suite: 'test:wallet:db' },
    ],
    blockedBy: ['B-1', 'B-2', 'B-3', 'B-14'],
  },
  {
    id: 'A-10', item: 'Templates (catalog, import, paid ownership)',
    evidence: [
      { kind: 'db', suite: 'test:templates:db' },
      { kind: 'db', suite: 'test:templates-ownership:db' },
      { kind: 'e2e', spec: 'tests/e2e/templates-live.spec.ts' },
    ],
    blockedBy: ['B-3'],
  },
  {
    id: 'A-11', item: 'Institution licenses (contracts, seats, budgets)',
    evidence: [
      { kind: 'db', suite: 'test:organizations:db' },
      { kind: 'db', suite: 'test:org-budgets:db' },
    ],
    blockedBy: [],
  },
  {
    id: 'A-12', item: 'Worst-case unit economics measured',
    evidence: [{ kind: 'unit', file: 'tests/foundation/commercial-release.test.ts', note: 'docs/evidence/dc074/unit-economics.md is generated from the code defaults' }],
    blockedBy: ['B-7', 'B-9'],
  },
  {
    id: 'A-13', item: 'Actual visual QA',
    evidence: [],
    blockedBy: ['B-12', 'B-16'],
  },
  {
    id: 'A-14', item: 'Privacy declarations, support playbooks, revenue reports and release manifest updated',
    evidence: [{ kind: 'gate', note: 'register, offer copy and ad SDK scan' }],
    blockedBy: ['B-11', 'B-12'],
  },
  {
    id: 'A-15', item: 'No unresolved commercial release blockers',
    evidence: [{ kind: 'gate' }],
    blockedBy: ['*'],
  },
]);
