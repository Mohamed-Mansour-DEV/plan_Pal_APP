import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// DC-040 review point 2. Erasure deletes database rows. It would miss a stored file
// (audio, export, attachment). DC-020 keeps recordings in memory only, and no code
// writes files or uses object storage. This guard fails when that changes, so the
// author must add an owner-keyed file deletion to the erasure lifecycle first.
const roots = ['apps/api/src', 'apps/web/src', 'apps/mobile/src', 'apps/mobile/app'];
const STORAGE_API = /\.storage\.from\(|\bcreateBucket\(|@aws-sdk\/client-s3|@google-cloud\/storage|@azure\/storage-blob|\bwriteFile(Sync)?\(|\bcreateWriteStream\(|\bappendFile(Sync)?\(|expo-file-system/;

function sources(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (name === 'node_modules' || name === '__tests__') continue;
    if (statSync(full).isDirectory()) files.push(...sources(full));
    else if (/\.(ts|tsx)$/.test(name)) files.push(full);
  }
  return files;
}

describe('DC-040 stored files', () => {
  it('no application code stores files or objects, so database erasure covers everything the app keeps', () => {
    const hits = roots.flatMap(root => sources(root)).filter(file => STORAGE_API.test(readFileSync(file, 'utf8'))).map(file => file.replaceAll('\\', '/'));
    expect(hits, 'File or object storage needs an owner-keyed deletion step in account/erasure.ts and a test.').toEqual([]);
  });
});
