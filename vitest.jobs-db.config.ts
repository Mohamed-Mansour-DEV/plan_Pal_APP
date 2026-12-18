import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-045: job queue and worker fault tests on real PostgreSQL.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/jobs-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 30000, fileParallelism: false } });
