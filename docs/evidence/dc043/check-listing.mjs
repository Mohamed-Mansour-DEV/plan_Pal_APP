#!/usr/bin/env node
// DC-043: checks the store listing draft. Run from the repository root:
//   node docs/evidence/dc043/check-listing.mjs
// It prints every field's length against its limit and fails (exit 1) when a field is over its
// limit, a banned name is used, or a sentence for a BLOCKED claim is still in the listing.
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "release/store-assets/metadata/en-US.md";
const source = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
// Listing text is everything before the "Not allowed" section, which names the banned words.
const listing = source.split("\n## Not allowed")[0];

const fields = [];
for (const m of listing.matchAll(/^\| ([^|]+?) \| (\d+) \| (.+?) \|$/gm))
  fields.push({ name: m[1], limit: Number(m[2]), text: m[3] });
for (const m of listing.matchAll(
  /^### (.+?) \(limit (\d+)\)\n\n```\n([\s\S]*?)\n```/gm,
))
  fields.push({ name: m[1], limit: Number(m[2]), text: m[3] });

const problems = [];
if (fields.length === 0) problems.push("no fields found");
for (const f of fields) {
  console.log(`${f.name}: ${f.text.length}/${f.limit}`);
  if (f.text.length > f.limit)
    problems.push(
      `${f.name} is ${f.text.length} characters, over the ${f.limit} limit`,
    );
}

// Microsoft product names, matched as whole words. "To Do" is matched only with its capitals,
// so the plain phrase "what to do first" is allowed.
const banned = [
  /\bmicrosoft\b/i,
  /\bfluent\b/i,
  /\bplanner\b/i,
  /\boutlook\b/i,
  /\bTo Do\b/,
  /\bto-do\b/i,
];
for (const re of banned)
  if (re.test(listing))
    problems.push(`banned name ${re} appears in the listing text`);

// Claims marked BLOCKED in claims-checklist.md, which must not be in the listing.
const blocked = [/\bexport/i, /larger text/i, /font size/i];
for (const re of blocked)
  if (re.test(listing))
    problems.push(`BLOCKED claim ${re} appears in the listing text`);

if (problems.length) {
  console.error(`FAIL (${problems.length})`);
  for (const p of problems) console.error(`- ${p}`);
  process.exit(1);
}
console.log(
  `PASS: ${fields.length} fields within limits, no banned names, no BLOCKED claims`,
);
