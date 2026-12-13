import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    // Tests use the DC-010 policy source directly (no build step needed).
    alias: { '@plan-pal/domain/classification': fileURLToPath(new URL('./packages/domain/classification/index.ts', import.meta.url)) },
  },
  test: {
    include: [
      'packages/domain/planner/**/*.test.mjs',
      'tests/foundation/**/*.test.ts',
      'tests/integration/classification/**/*.test.ts',
      'tests/evaluation/classification/**/*.ts',
      'tests/domain/**/*.test.ts',
    ],
    passWithNoTests: false,
    testTimeout: 15000,
    fileParallelism: false,
  },
});
