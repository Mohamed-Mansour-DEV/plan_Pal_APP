import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/profile-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 15000, fileParallelism: false } });
