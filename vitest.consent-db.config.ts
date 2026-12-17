import { domainAliases } from './vitest.domain.js';
import { defineConfig } from 'vitest/config';
// DC-041: AI-sharing consent endpoints and server enforcement on a disposable PostgreSQL database.
export default defineConfig({
  resolve: { alias: domainAliases },
  test: { include: ['tests/consent-db/**/*.test.mjs'], passWithNoTests: false, testTimeout: 30000, fileParallelism: false } });
