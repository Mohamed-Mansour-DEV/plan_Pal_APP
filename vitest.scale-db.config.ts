import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-046: scratch-database suites for query plans, retention and the owner move rehearsal.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/scale-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 60000, hookTimeout: 180000, fileParallelism: false },
});
