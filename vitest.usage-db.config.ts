import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-048: distributed quotas, metering, provider protection and the cost model, on scratch PostgreSQL databases.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/usage-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 60000, hookTimeout: 180000, fileParallelism: false },
});
