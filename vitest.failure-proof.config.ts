import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/ci/intentional-failure.test.ts'],
    passWithNoTests: false,
    fileParallelism: false,
  },
});
