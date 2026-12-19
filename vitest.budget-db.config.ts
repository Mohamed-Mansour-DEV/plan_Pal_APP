import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-065: the budget ledger (money, token, concurrency, request windows, idempotency, reconcile) on scratch PostgreSQL databases.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/budget-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 60000, hookTimeout: 180000, fileParallelism: false },
});
