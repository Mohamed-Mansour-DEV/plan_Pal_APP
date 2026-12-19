import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-060: store-backed referral redemption, on scratch PostgreSQL databases.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/redemption-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 60000, hookTimeout: 180000, fileParallelism: false },
});
