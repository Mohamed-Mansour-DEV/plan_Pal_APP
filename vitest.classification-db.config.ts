import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-011: classification lifecycle on real PostgreSQL (same harness as the DC-007/DC-008 database tests).
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/classification-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 30000, fileParallelism: false } });
