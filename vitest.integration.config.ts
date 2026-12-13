import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';

// DC-011: the API imports the DC-010 policy package; tests use its source, so no build step is needed.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: {
    include: ['tests/integration/**/*.test.ts'],
    passWithNoTests: false,
    testTimeout: 15000,
    fileParallelism: false,
  },
});
