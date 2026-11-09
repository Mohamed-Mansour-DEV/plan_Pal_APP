import { writeFileSync, mkdirSync } from 'node:fs';
import { operations } from '../../packages/contracts/src/definitions.mjs';
import { createApp } from '../../apps/api/src/app.ts';

// Inspect the actual application route registry, never register substitute
// success handlers or treat test-only fixtures as implemented product CRUD.
const app = createApp();
await app.ready();
const routes = operations.map(operation => {
  const url = '/api/v1' + operation.path.replace(/\{([^}]+)\}/g, ':$1');
  return { method: operation.method.toUpperCase(), path: url,
    registered: app.hasRoute({ method: operation.method.toUpperCase(), url }) };
});
const report = {
  task: 'DC-003', checkedAt: new Date().toISOString(),
  identityRouteRegistered: app.hasRoute({ method: 'GET', url: '/api/v1/identity/session' }),
  registeredProductRoutes: routes.filter(route => route.registered).length,
  productRouteCount: routes.length, routes,
  fullDomainCrudVerified: false, independentReviewPassed: false,
  status: 'integration acceptance pending', done: false,
  blockers: [
    'The standalone identity branch awaits downstream product routes.',
    'Two authorized managed accounts must exercise the registered product routes. Local PostgreSQL tests use injected test identities.',
    'The source requires CRUD acceptance in DC-003 while downstream CRUD tickets depend on DC-003; shared sequencing decision is pending.',
    'Independent DC-003 review acceptance is pending.',
  ],
};
await app.close();
mkdirSync('docs/evidence/dc003',{recursive:true});
writeFileSync('docs/evidence/dc003/acceptance-audit.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({identityRouteRegistered:report.identityRouteRegistered,registeredProductRoutes:report.registeredProductRoutes,productRouteCount:report.productRouteCount,status:report.status,done:report.done}));
process.exitCode = 2;
