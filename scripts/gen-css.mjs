// Generates tokens.css from tokens.json so the two can never drift.
import { readFileSync, writeFileSync } from "node:fs";

const src = new URL("../docs/design/tokens.json", import.meta.url);
const out = new URL("../packages/design-tokens/tokens.css", import.meta.url);
const t = JSON.parse(readFileSync(src, "utf8"));

const colorVars = (mode) =>
  Object.entries(t.color).map(([k, v]) => `  --pp-${k}: ${v[mode]};`).join("\n");

const lines = [
  "/* GENERATED from docs/design/tokens.json - do not edit by hand. */",
  ":root {",
  colorVars("light"),
  `  --pp-font: ${t.font.family.web};`,
  ...Object.entries(t.space).map(([k, v]) => `  --pp-space-${k}: ${v}px;`),
  ...Object.entries(t.radius).map(([k, v]) => `  --pp-radius-${k}: ${v}px;`),
  `  --pp-control-h: ${t.size["control-desktop"]}px;`,
  `  --pp-focus-width: ${t.stroke["focus-ring"]}px;`,
  `  --pp-focus-offset: ${t.stroke["focus-offset"]}px;`,
  `  --pp-shadow-popover: ${t.shadow.popover};`,
  `  --pp-motion: ${t.motion["feedback-ms"]}ms;`,
  "}",
  "",
  '[data-theme="light"] {',
  colorVars("light"),
  "}",
  "",
  '[data-theme="dark"] {',
  colorVars("dark"),
  "}",
  "",
  "@media (prefers-color-scheme: dark) {",
  '  :root:not([data-theme="light"]) {',
  colorVars("dark").replace(/^/gm, "  "),
  "  }",
  "}",
  "",
  "@media (prefers-reduced-motion: reduce) {",
  "  :root { --pp-motion: 0ms; }",
  "}",
  "",
];
writeFileSync(out, lines.join("\n"));
console.log("wrote", out.pathname);
