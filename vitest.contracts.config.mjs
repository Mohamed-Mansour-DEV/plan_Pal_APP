import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/contracts/tests/**/*.test.mjs'],
    passWithNoTests: false,
    fileParallelism: false,
    reporters: ['verbose'],
  },
});
