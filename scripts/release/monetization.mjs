/**
 * DC-064 monetization checks used by the launch gate and its tests.
 * Pure functions over files: no network, no store accounts, no secrets.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** User-facing words that promise money off or a reward. Each match must be redeemable or recorded as a blocker. */
export const OFFER_PATTERNS = [
  /\b\d{1,3}\s?% off\b/i, /\bdiscount\b/i, /\bfree trial\b/i, /\bpromo(?:tion(?:al)?)? code\b/i, /\boffer code\b/i,
  /\bredeem(?:s|ed|ing)?\b/i, /\bearn (?:a |an )?(?:credit|reward|discount|free)/i, /\breferral (?:bonus|reward|credit)\b/i, /\bcashback\b/i,
];
/** Ad, attribution and tracking SDK package names (npm and React Native / Capacitor wrappers). */
export const AD_SDK_PATTERNS = [
  /google-mobile-ads/i, /\badmob\b/i, /react-native-fbsdk/i, /facebook-(?:nodejs-)?business-sdk/i, /\bappsflyer\b/i,
  /react-native-adjust|@adjust\//i, /react-native-branch|branch-sdk/i, /applovin/i, /unity-ads/i, /ironsource/i,
  /@react-native-firebase\/analytics/i, /firebase\/analytics/i, /\bmixpanel\b/i, /\bsegment\b.*analytics|@segment\//i,
];
const SOURCE = /\.(tsx?|jsx?|mjs|json|html|md)$/;
const SKIP = new Set(['node_modules', 'dist', 'build', '.git', 'test-results', 'playwright-report']);

function* walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (SOURCE.test(name) && !/\.(test|spec)\.[a-z]+$/.test(name)) yield full;
  }
}

/** User-facing places: app code (string literals) and the store listing text (whole lines). */
export const OFFER_SOURCES = ['apps/web/src', 'apps/mobile/src', 'apps/mobile/app', 'release/store-assets/metadata'];

/** Every user-facing text that matches an offer pattern: { file, line, text }. */
export function scanAdvertisedOffers(root, dirs = OFFER_SOURCES) {
  const found = [];
  for (const dir of dirs) {
    for (const file of walk(path.join(root, dir))) {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      const listing = file.endsWith('.md');
      lines.forEach((line, i) => {
        for (const literal of listing ? ['"' + line + '"'] : line.match(/(['"`])(?:\\.|(?!\1).)*\1/g) ?? []) {
          const text = literal.slice(1, -1);
          // Sentences only: a lone word such as 'redeem' is an identifier (an action name), not copy.
          if (/\s/.test(text.trim()) && OFFER_PATTERNS.some((p) => p.test(text))) found.push({ file: path.relative(root, file).split(path.sep).join('/'), line: i + 1, text });
        }
      });
      // JSX and HTML text between tags (>text<), which has no quotes. Multi-line children are joined; {expressions} are left out.
      if (/\.(tsx|jsx|html)$/.test(file)) {
        const whole = readFileSync(file, 'utf8');
        for (const match of whole.matchAll(/>([^<>{}]*\S[^<>{}]*)</g)) {
          const text = match[1].replace(/\s+/g, ' ').trim();
          if (/\s/.test(text) && OFFER_PATTERNS.some((p) => p.test(text))) {
            found.push({ file: path.relative(root, file).split(path.sep).join('/'), line: whole.slice(0, match.index + 1 + match[1].search(/\S/)).split('\n').length, text });
          }
        }
      }
    }
  }
  return found;
}

/** Ad/tracking packages named in the lockfiles (root and mobile app; installed, direct or transitive). */
export function scanAdSdks(root, lockfiles = ['package-lock.json', 'apps/mobile/package-lock.json']) {
  const packages = [];
  for (const rel of lockfiles) {
    const lock = path.join(root, rel);
    if (existsSync(lock)) packages.push(...Object.keys(JSON.parse(readFileSync(lock, 'utf8')).packages ?? {}).map((p) => p.replace(/^.*node_modules\//, '')).filter(Boolean));
  }
  return [...new Set(packages.filter((name) => AD_SDK_PATTERNS.some((p) => p.test(name))))].sort();
}

const STATES = new Set(['open', 'closed']);
/** Validates the blocker register; returns a list of problems (empty = valid). */
export function validateRegister(register, root) {
  const problems = [];
  if (!Array.isArray(register?.blockers)) return ['blockers.json must have a "blockers" array'];
  const ids = new Set();
  for (const b of register.blockers) {
    const at = b?.id ?? '(no id)';
    if (!/^B-\d+$/.test(b?.id ?? '')) problems.push(`${at}: id must look like B-1`);
    if (ids.has(b?.id)) problems.push(`${at}: duplicate id`);
    ids.add(b?.id);
    for (const field of ['title', 'blocks', 'clears']) if (typeof b?.[field] !== 'string' || !b[field].trim()) problems.push(`${at}: ${field} is required`);
    if (!STATES.has(b?.state)) problems.push(`${at}: state must be open or closed`);
    if (b?.state === 'closed') {
      if (typeof b.evidence !== 'string' || !b.evidence.trim()) problems.push(`${at}: a closed blocker needs evidence (a repository path)`);
      else if (root && !existsSync(path.join(root, b.evidence))) problems.push(`${at}: evidence ${b.evidence} does not exist`);
    }
  }
  return problems;
}

/** An offer is acceptable only when an approved, redeemable offer covers its text, or an OPEN blocker records it. */
export function unaccountedOffers(offers, approved, register) {
  const covered = (o) => (approved?.offers ?? []).some((a) => a.redeemable === true && o.file === a.file && o.text.includes(a.text))
    || (register?.blockers ?? []).some((b) => b.state === 'open' && (b.offers ?? []).some((r) => r.file === o.file && o.text.includes(r.text)));
  return offers.filter((o) => !covered(o));
}

/** The launch decision. Never "ready" while anything is open, unaccounted or invalid. */
export function launchGate({ register, approved, offers, adSdks, approvedAdSdks = [], root }) {
  const problems = validateRegister(register, root);
  const open = (register?.blockers ?? []).filter((b) => b.state === 'open');
  const loose = unaccountedOffers(offers, approved, register);
  const ads = adSdks.filter((name) => !approvedAdSdks.includes(name));
  const ready = problems.length === 0 && open.length === 0 && loose.length === 0 && ads.length === 0;
  return { ready, problems, open, unaccountedOffers: loose, unapprovedAdSdks: ads };
}

/** SHA-256 of a migration as scripts/db/migrate.mjs records it (CRLF normalised). */
export const migrationChecksum = (text) => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
