// Shared helpers for the DC-042 release scripts. No dependencies beyond Node itself.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// Values that must never ship inside an app binary or a release manifest. The Supabase
// publishable key (sb_publishable_…) is public by design and is not matched.
export const SECRET_PATTERNS = [
  { name: 'OpenAI API key', re: /sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/ },
  { name: 'Supabase secret key', re: /sb_secret_[A-Za-z0-9_-]{16,}/ },
  { name: 'Supabase service role', re: /service_role/ },
  { name: 'private key', re: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { name: 'AWS access key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: 'Google service account', re: /"type"\s*:\s*"service_account"/ },
  { name: 'App Store Connect API key file', re: /AuthKey_[A-Z0-9]{10}\.p8/ },
];

export function findSecrets(text) {
  return SECRET_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.name);
}

// Minimal ZIP reader (IPA, AAB and APK files are ZIP archives). Reads the central directory,
// supports stored and deflated entries, and skips entries larger than maxBytes uncompressed or
// with another compression method. A skipped entry carries the reason.
export function* zipEntries(buf, { maxBytes = 64 * 1024 * 1024 } = {}) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a ZIP archive (no end-of-central-directory record)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt ZIP central directory');
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (size > maxBytes) { yield { name, skipped: true, reason: `uncompressed size ${size} bytes is over the ${maxBytes}-byte limit` }; continue; }
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compressed);
    if (method === 0) yield { name, data: raw };
    else if (method === 8) yield { name, data: inflateRawSync(raw) };
    else yield { name, skipped: true, reason: `compression method ${method} is not supported` };
  }
}

// Entries that hold app code or the JavaScript bundle: where a build-time secret would land.
// If one of these cannot be scanned, the scan has not covered the app and must fail.
export const CODE_ENTRY = /(?:\.dex|\.jsbundle|\.bundle|\.hbc)$/i;

// Scans every entry of an app archive. Returns [{ entry, secrets }] for each hit, and the
// skipped entries as [{ entry, reason, code }], where code is true for a code or bundle entry.
export function scanArchive(path, options) {
  const hits = [];
  const skipped = [];
  for (const e of zipEntries(readFileSync(path), options)) {
    if (e.skipped) { skipped.push({ entry: e.name, reason: e.reason, code: CODE_ENTRY.test(e.name) }); continue; }
    const secrets = findSecrets(e.data.toString('latin1'));
    if (secrets.length) hits.push({ entry: e.name, secrets });
  }
  return { hits, skipped };
}
