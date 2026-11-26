// DC-004 evidence script (not part of lint/CI). Run from the repo root in a scratch copy where `npm i --no-save axe-core puppeteer-core` has been run:
//   node docs/evidence/dc004/a11y-check.mjs   (needs google-chrome at /usr/bin/google-chrome)
import puppeteer from "puppeteer-core";
import { readFileSync } from "node:fs";
const axeSrc = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"], headless: "new" });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 900 });
await p.goto("file://" + process.cwd() + "/docs/design/component-reference.html");
await p.evaluate(axeSrc);
for (const theme of ["light", "dark"]) {
  const res = await p.evaluate(async (t) => {
    return await axe.run(`.theme[data-theme="${t}"]`, { runOnly: ["wcag2a","wcag2aa","wcag21aa","wcag22aa"] });
  }, theme);
  console.log(`== ${theme}: violations=${res.violations.length} incomplete=${res.incomplete.length}`);
  for (const v of res.violations) console.log(" -", v.id, v.impact, v.nodes.length, "nodes:", v.help, "|", v.nodes[0].target.join(" "));
  for (const v of res.incomplete) console.log(" ? ", v.id, v.nodes.length, "nodes");
}
// touch target / layout-shift measurements
const m = await p.evaluate(() => {
  const q = (s) => document.querySelector(`.theme[data-theme="light"] ${s}`)?.getBoundingClientRect();
  const chk = q(".pp-check"), inp = q('.pp-input:not([aria-invalid])'), bad = q('.pp-input[aria-invalid="true"]');
  return { checkbox: [chk.width, chk.height], inputH: inp.height, invalidH: bad.height, rowTitleFont: getComputedStyle(document.querySelector(".pp-row-title")).fontSize };
});
console.log(JSON.stringify(m));
await p.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await p.reload(); await p.evaluate(axeSrc);
const mm = await p.evaluate(() => {
  const hit = document.querySelector('.theme[data-theme="light"] .pp-check-hit').getBoundingClientRect();
  const t = document.querySelector('.theme[data-theme="light"] .pp-row-title');
  return { coarse: matchMedia("(pointer: coarse)").matches, checkboxHit: [hit.width, hit.height], rowTitleFont: getComputedStyle(t).fontSize, inputFont: getComputedStyle(document.querySelector(".pp-input")).fontSize, btnMinH: document.querySelector(".pp-btn").getBoundingClientRect().height, pageOverflow: document.documentElement.scrollWidth > innerWidth };
});
console.log("mobile", JSON.stringify(mm));
await b.close();
