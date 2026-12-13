import { fileURLToPath } from 'node:url';

// The API registers both services at startup. Standalone suites must also work before a build.
export const domainAliases = {
  '@plan-pal/domain/classification': fileURLToPath(new URL('./packages/domain/classification/index.ts', import.meta.url)),
  '@plan-pal/domain/planner': fileURLToPath(new URL('./packages/domain/planner/index.ts', import.meta.url)),
};
