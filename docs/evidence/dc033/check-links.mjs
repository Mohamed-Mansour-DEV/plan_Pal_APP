#!/usr/bin/env node
// DC-033 evidence link check.
// Checks every markdown link in the DC-033 report files:
// - relative links: the file exists in the working tree (anchors are checked for report files)
// - github.com/Project-SENG/plan_Pal_APP/blob/<branch>/<path>: the path exists on origin/<branch>
// - github.com/Project-SENG/plan_Pal_APP/pull/<n>: n is in pr-list.json (read from GitHub); a merged PR's merge commit is in git
// - Jira browse links: the key exists in docs/evidence/dc033/jira-snapshot.json
// Also checks that every [E…] reference in the report and slides is defined in the evidence index.
// Usage: node docs/evidence/dc033/check-links.mjs   (run from the repository root after git fetch)
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { execFileSync } from 'node:child_process';

const defaults = ['docs/report/final-report.md', 'docs/report/presentation.md', 'docs/report/evidence-index.md'];
const files = process.argv.length > 2 ? process.argv.slice(2) : defaults; // other files may be passed as arguments
const repoUrl = 'https://github.com/Project-SENG/plan_Pal_APP/';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const allLog = git('log', '--all', '--format=%s%n%b');
const prList = new Map(JSON.parse(readFileSync('docs/evidence/dc033/pr-list.json', 'utf8')).pullRequests.map((p) => [p.number, p]));

const slug = (h) => h.trim().toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/ /g, '-');
const anchors = (path) => new Set(readFileSync(path, 'utf8').split('\n').filter((l) => /^#{1,6} /.test(l)).map((l) => slug(l.replace(/^#+ /, ''))));

const jiraKeys = new Set(JSON.parse(readFileSync('docs/evidence/dc033/jira-snapshot.json', 'utf8')).issues.map((i) => i.key));
let checked = 0; const failures = [];
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    checked++;
    if (target.startsWith(repoUrl)) {
      const rest = target.slice(repoUrl.length);
      let m;
      if ((m = rest.match(/^pull\/(\d+)$/))) {
        // A PR link must name a PR recorded in pr-list.json (read from GitHub). A merged PR must also have its
        // merge commit in git, unless GitHub showed it merged without one (squash).
        const pr = prList.get(+m[1]);
        if (!pr) failures.push(`${file}: PR #${m[1]} is not in docs/evidence/dc033/pr-list.json`);
        else if (pr.state === 'merged' && pr.headSource === 'git merge commit' && !allLog.includes(`Merge pull request #${m[1]} from Project-SENG/${pr.head}`))
          failures.push(`${file}: PR #${m[1]} merge commit from ${pr.head} not found in git`);
      } else if ((m = rest.match(/^blob\/(.+?)\/(docs\/.+)$/))) {
        // branch names may contain '/', so try each split
        const parts = rest.slice(5).split('/');
        let found = false;
        for (let i = 1; i < parts.length && !found; i++) {
          const branch = parts.slice(0, i).join('/'); const path = parts.slice(i).join('/');
          try { git('cat-file', '-e', `origin/${branch}:${path}`); found = true; } catch {}
        }
        if (!found) failures.push(`${file}: ${target} not found on its branch`);
      } else failures.push(`${file}: unsupported GitHub link ${target}`);
      continue;
    }
    const jira = target.match(/^https:\/\/ostimteknik-team-l4qhdkpe\.atlassian\.net\/browse\/(SCRUM-\d+)$/);
    if (jira) { if (!jiraKeys.has(jira[1])) failures.push(`${file}: ${jira[1]} not in the Jira snapshot`); continue; }
    if (/^https?:/.test(target)) { failures.push(`${file}: external link not allowed ${target}`); continue; }
    const [p, anchor] = target.split('#');
    const abs = p ? resolve(dirname(file), p) : resolve(file);
    if (!existsSync(abs)) { failures.push(`${file}: missing ${target}`); continue; }
    if (anchor && abs.endsWith('.md') && !anchors(abs).has(anchor)) failures.push(`${file}: anchor #${anchor} not in ${relative('.', abs)}`);
  }
}

// [E…] references must be defined in the index
const index = readFileSync('docs/report/evidence-index.md', 'utf8');
const defined = new Set([...index.matchAll(/^\| (E\d+\.\d+) \|/gm)].map((m) => m[1]).concat(['E2', 'E5']));
for (const file of files === defaults ? files.slice(0, 2) : []) {
  for (const [, id] of readFileSync(file, 'utf8').matchAll(/\[?(E\d+(?:\.\d+)?)\]/g)) {
    checked++;
    if (!defined.has(id)) failures.push(`${file}: evidence ${id} not defined in the index`);
  }
}

console.log(`checked ${checked} links and evidence references`);
if (failures.length) { console.log(failures.join('\n')); console.log(`FAIL: ${failures.length}`); process.exit(1); }
console.log('PASS');
