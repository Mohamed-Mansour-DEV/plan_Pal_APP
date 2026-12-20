/**
 * DC-064 server release manifest: what exactly is being released on the server side, with no secret values.
 * The mobile builds have their own manifest and SHA256SUMS (DC-042, apps/mobile/scripts/release-manifest.mjs);
 * this one records the server half and the monetization launch gate, and names the mobile manifest to pair with.
 *
 *   node scripts/release/manifest.mjs > release-manifest.json
 *
 * Commit, migrations (with the checksums db:migrate records), workspace versions, the Node/npm
 * engines, environment variable NAMES from .env.example (never values), and the launch gate result.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchGate, migrationChecksum, scanAdSdks, scanAdvertisedOffers } from './monetization.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const git = (...args) => { const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const pkg = JSON.parse(read('package.json'));
const workspaces = Object.fromEntries(['apps/api', 'apps/web', 'packages/contracts', 'packages/domain']
  .filter((dir) => existsSync(path.join(root, dir, 'package.json')))
  .map((dir) => { const p = JSON.parse(read(path.join(dir, 'package.json'))); return [p.name, p.version]; }));
const migrations = readdirSync(path.join(root, 'db/migrations')).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort()
  .map((file) => ({ file, sha256: migrationChecksum(read(path.join('db/migrations', file))) }));
const envNames = existsSync(path.join(root, '.env.example'))
  ? [...new Set(read('.env.example').split(/\r?\n/).map((l) => /^([A-Z][A-Z0-9_]*)=/.exec(l)?.[1]).filter(Boolean))] : [];
const approved = JSON.parse(read('docs/evidence/dc064/approved-offers.json'));
const status = git('status', '--porcelain');
const gate = launchGate({ register: JSON.parse(read('docs/evidence/dc064/blockers.json')), approved,
  offers: scanAdvertisedOffers(root), adSdks: scanAdSdks(root), approvedAdSdks: approved.adSdks ?? [], root });

console.log(JSON.stringify({
  manifest: 'plan-pal-release', generated_at: new Date().toISOString(),
  commit: git('rev-parse', 'HEAD'), branch: git('rev-parse', '--abbrev-ref', 'HEAD'), dirty: status === null ? null : status !== '',
  engines: pkg.engines ?? null, workspaces, migrations, environment_variable_names: envNames,
  mobile_manifest: 'apps/mobile/scripts/release-manifest.mjs (DC-042): run for the EAS builds and keep its output beside this one',
  // DC-074: the commercial acceptance run and the worst-case economics to keep with this release.
  commercial_acceptance: 'scripts/release/commercial-acceptance.mjs (DC-074): run it for this commit and keep dc074-acceptance.txt beside this manifest',
  unit_economics: 'docs/evidence/dc074/unit-economics.md (regenerate with npm run release:economics after any price, allowance or ceiling change)',
  launch_gate: { ready: gate.ready, open_blockers: gate.open.map((b) => b.id), unaccounted_offers: gate.unaccountedOffers.length, unapproved_ad_sdks: gate.unapprovedAdSdks },
}, null, 2));
