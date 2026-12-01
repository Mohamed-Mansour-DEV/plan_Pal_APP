// WCAG 2.x contrast check for every token pair used in Plan Pal. Exits 1 on failure.
import { readFileSync, writeFileSync } from "node:fs";

const t = JSON.parse(readFileSync(new URL("../docs/design/tokens.json", import.meta.url), "utf8"));

const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// [foreground, background, kind, min]
const TEXT = 4.5, UI = 3;
const pairs = [
  ["text-primary", "surface", "text", TEXT],
  ["text-primary", "canvas", "text", TEXT],
  ["text-primary", "sidebar", "text", TEXT],
  ["text-primary", "selected-surface", "text", TEXT],
  ["text-secondary", "surface", "text", TEXT],
  ["text-secondary", "canvas", "text", TEXT],
  ["text-secondary", "sidebar", "text", TEXT],
  ["text-secondary", "selected-surface", "text", TEXT],
  ["primary", "surface", "link text", TEXT],
  ["primary", "canvas", "link text", TEXT],
  ["primary", "sidebar", "link text", TEXT],
  ["primary", "selected-surface", "link text", TEXT],
  ["primary-on-fill", "primary", "button text", TEXT],
  ["danger", "surface", "error text", TEXT],
  ["danger", "canvas", "error text", TEXT],
  ["success", "surface", "text", TEXT],
  ["warning", "surface", "text", TEXT],
  ["control-border", "surface", "control boundary", UI],
  ["control-border", "canvas", "control boundary", UI],
  ["control-border", "sidebar", "control boundary", UI],
  ["primary", "surface", "focus ring / selected indicator", UI],
  ["primary", "canvas", "focus ring / selected indicator", UI],
  ["primary", "sidebar", "focus ring / selected indicator", UI],
  ["primary", "selected-surface", "focus ring on selection", UI],
];

const rows = [];
let failures = 0;
for (const mode of ["light", "dark"]) {
  for (const [fg, bg, kind, min] of pairs) {
    const r = ratio(t.color[fg][mode], t.color[bg][mode]);
    const pass = r >= min;
    if (!pass) failures++;
    rows.push({ mode, fg, bg, kind, min, ratio: +r.toFixed(2), pass });
  }
  // divider is decorative: report only, never counted as a failure.
  const d = ratio(t.color.divider[mode], t.color.surface[mode]);
  rows.push({ mode, fg: "divider", bg: "surface", kind: "decorative (info only)", min: 0, ratio: +d.toFixed(2), pass: true });
}

const md = [
  "# DC-004 contrast report",
  "",
  `Generated from docs/design/tokens.json. Result: ${failures === 0 ? "ALL PASS" : failures + " FAIL"}.`,
  "",
  "| Mode | Foreground | Background | Use | Required | Ratio | Result |",
  "|---|---|---|---|---:|---:|---|",
  ...rows.map((r) => `| ${r.mode} | ${r.fg} | ${r.bg} | ${r.kind} | ${r.min || "-"} | ${r.ratio} | ${r.pass ? "pass" : "**FAIL**"} |`),
  "",
  "Divider is decorative only and must never be the sole boundary of a checkbox or input (spec section 2).",
  "",
].join("\n");

writeFileSync(new URL("../docs/design/contrast-report.md", import.meta.url), md);
console.log(md);
process.exit(failures ? 1 : 0);
