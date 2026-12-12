import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// DC-011: the API imports the DC-010 policy package; tests use its source, so no build step is needed.
export default defineConfig({
  resolve: { alias: { '@plan-pal/domain/classification': fileURLToPath(new URL('./packages/domain/classification/index.ts', import.meta.url)) } },
  test: {
    include: ['tests/integration/**/*.test.ts'],
    passWithNoTests: false,
    testTimeout: 15000,
    fileParallelism: false,
  },
});
