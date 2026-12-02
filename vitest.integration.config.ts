import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.ts'],
    passWithNoTests: false,
    testTimeout: 15000,
    fileParallelism: false,
  },
});
