/**
 * DC-064 launch gate: prints every commercial blocker and exits 1 until monetization may launch.
 *
 *   node scripts/release/launch-gate.mjs          (exit 0 = ready, 1 = blocked, 2 = register invalid)
 *
 * Ready requires: a valid register with no open blocker, every advertised offer redeemable
 * (docs/evidence/dc064/approved-offers.json), and no unapproved ad or tracking SDK.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchGate, scanAdSdks, scanAdvertisedOffers } from './monetization.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
const register = read('docs/evidence/dc064/blockers.json');
const approved = read('docs/evidence/dc064/approved-offers.json');
const result = launchGate({ register, approved, offers: scanAdvertisedOffers(root), adSdks: scanAdSdks(root), approvedAdSdks: approved.adSdks ?? [], root });

console.log(`DC-064 launch gate: ${result.ready ? 'READY' : 'BLOCKED'}`);
for (const p of result.problems) console.log(`  register problem: ${p}`);
for (const b of result.open) console.log(`  open ${b.id}: ${b.title}  [clears: ${b.clears}]`);
for (const o of result.unaccountedOffers) console.log(`  advertised offer not redeemable or recorded: ${o.file}:${o.line} "${o.text}"`);
for (const name of result.unapprovedAdSdks) console.log(`  unapproved ad/tracking SDK: ${name}`);
process.exit(result.problems.length ? 2 : result.ready ? 0 : 1);
