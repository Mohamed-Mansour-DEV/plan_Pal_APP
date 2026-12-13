import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
// DC-011: classification lifecycle on real PostgreSQL (same harness as the DC-007/DC-008 database tests).
export default defineConfig({
  resolve: { alias: { '@plan-pal/domain/classification': fileURLToPath(new URL('./packages/domain/classification/index.ts', import.meta.url)) } },
  test: { include: ['tests/classification-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 30000, fileParallelism: false } });
