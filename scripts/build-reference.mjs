// Builds docs/design/component-reference.html (self-contained: CSS inlined, light + dark panels).
import { readFileSync, writeFileSync } from "node:fs";
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const tokens = rd("../packages/design-tokens/tokens.css");
const comps = rd("../apps/web/src/styles/components.css");

const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const ICON = {
  more: icon('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  today: icon('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/>'),
  tasks: icon('<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>'),
  matrix: icon('<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>'),
  schedule: icon('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'),
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>'),
};

let uid = 0;
const field = (label, attrs, extra = "") => { const id = "f" + (++uid); return `<div class="pp-field"><label class="pp-label" for="${id}">${label}</label><input id="${id}" class="pp-input" ${attrs}>${extra}</div>`; };
const sec = (title, body) => `<section><h3>${title}</h3>${body}</section>`;
const cell = (label, html) => `<div class="cell"><div class="cap">${label}</div>${html}</div>`;
const grid = (cells) => `<div class="grid">${cells.join("")}</div>`;

const panel = (mode) => `
<div class="pp-root theme" data-theme="${mode}">
  <h2>${mode === "light" ? "Light" : "Dark"} theme</h2>

  ${sec("Button", grid([
    cell("primary / default", `<button class="pp-btn pp-btn--primary">Add task</button>`),
    cell("primary / hover", `<button class="pp-btn pp-btn--primary is-hover">Add task</button>`),
    cell("primary / focus", `<button class="pp-btn pp-btn--primary is-focus">Add task</button>`),
    cell("primary / loading", `<button class="pp-btn pp-btn--primary" aria-busy="true"><span class="pp-spinner"></span>Saving</button>`),
    cell("primary / disabled", `<button class="pp-btn pp-btn--primary" disabled>Add task</button>`),
    cell("secondary / default", `<button class="pp-btn">Cancel</button>`),
    cell("secondary / hover", `<button class="pp-btn is-hover">Cancel</button>`),
    cell("secondary / disabled", `<button class="pp-btn" disabled>Cancel</button>`),
    cell("ghost", `<button class="pp-btn pp-btn--ghost">Build schedule</button>`),
    cell("danger (error)", `<button class="pp-btn pp-btn--danger">Delete task</button>`),
    cell("icon button", `<button class="pp-icon-btn" aria-label="More actions">${ICON.more}</button>`),
  ]))}

  ${sec("Input", grid([
    cell("default", field("Title",'placeholder="Task title"')),
    cell("hover", field("Title",'placeholder="Task title" data-state="hover"').replace('class="pp-input"','class="pp-input is-hover"')),
    cell("focus", field("Title",'placeholder="Task title"').replace('class="pp-input"','class="pp-input is-focus"')),
    cell("error", field("Title",'aria-invalid="true" aria-describedby="err-'+(uid+1)+'" value=""',`<span class="pp-error-text" id="err-${uid+1}">Title is required (1-120 characters).</span>`)),
    cell("disabled", field("Title",'disabled value="Locked"')),
  ]))}

  ${sec("Checkbox", grid([
    cell("unchecked", `<input type="checkbox" class="pp-check" aria-label="Complete task">`),
    cell("checked", `<input type="checkbox" class="pp-check" checked aria-label="Completed task">`),
    cell("focus", `<input type="checkbox" class="pp-check is-focus" aria-label="Complete task">`),
    cell("disabled", `<input type="checkbox" class="pp-check" disabled aria-label="Unavailable">`),
  ]))}

  ${sec("Priority tag (quadrant + meaning always in text)", grid([
    cell("Q1", `<span class="pp-tag pp-tag--q1">Q1 Do first</span>`),
    cell("Q2", `<span class="pp-tag pp-tag--q2">Q2 Schedule</span>`),
    cell("Q3", `<span class="pp-tag pp-tag--q3">Q3 Handle quickly</span>`),
    cell("Q4", `<span class="pp-tag pp-tag--q4">Q4 Consider later</span>`),
    cell("needs clarification", `<span class="pp-tag pp-tag--unknown">Needs clarification</span>`),
  ]))}

  ${sec("Task row", `<div class="rows">
    <div class="pp-row"><span class="pp-check-hit"><input type="checkbox" class="pp-check" aria-label="Complete"></span><div><button class="pp-row-title">Submit assignment</button><div class="pp-row-meta">Study &middot; Tomorrow &middot; 90 min</div></div><span class="pp-tag pp-tag--q1">Q1 Do first</span><button class="pp-icon-btn" aria-label="More">${ICON.more}</button></div>
    <div class="pp-row is-hover"><span class="pp-check-hit"><input type="checkbox" class="pp-check" aria-label="Complete"></span><div><button class="pp-row-title">Revise chapter 3 (hover)</button><div class="pp-row-meta">Study &middot; Friday &middot; 60 min</div></div><span class="pp-tag pp-tag--q2">Q2 Schedule</span><button class="pp-icon-btn" aria-label="More">${ICON.more}</button></div>
    <div class="pp-row" aria-current="true"><span class="pp-check-hit"><input type="checkbox" class="pp-check" aria-label="Complete"></span><div><button class="pp-row-title">Pay invoice (selected)</button><div class="pp-row-meta"><span class="is-overdue">Overdue</span> &middot; Inbox</div></div><span class="pp-tag pp-tag--q3">Q3 Handle quickly</span><button class="pp-icon-btn" aria-label="More">${ICON.more}</button></div>
    <div class="pp-row is-done"><span class="pp-check-hit"><input type="checkbox" class="pp-check" checked aria-label="Completed"></span><div><button class="pp-row-title">Reorganize wallpapers (completed)</button><div class="pp-row-meta">Personal</div></div><span class="pp-tag pp-tag--q4">Q4 Consider later</span><button class="pp-icon-btn" aria-label="More">${ICON.more}</button></div>
  </div>`)}

  ${sec("Card and quadrant panel", grid([
    cell("card", `<div class="pp-card"><strong>Today</strong><div class="pp-row-meta">3 scheduled &middot; 120 min</div></div>`),
    cell("Q1/Q2 blue edge", `<div class="pp-panel-q pp-panel-q--edge-blue"><strong>Q1 Do first</strong><div class="pp-row-meta">Important and urgent</div></div>`),
    cell("Q3/Q4 neutral edge", `<div class="pp-panel-q pp-panel-q--edge-neutral"><strong>Q3 Handle quickly</strong><div class="pp-row-meta">Urgent, not important</div></div>`),
  ]))}

  ${sec("Dialog", `<div class="pp-dialog" role="dialog" aria-labelledby="d-${mode}"><h2 id="d-${mode}">Delete this task?</h2><div class="pp-row-meta">Its scheduled block is removed too. This cannot be undone.</div><div class="pp-dialog-actions"><button class="pp-btn">Cancel</button><button class="pp-btn pp-btn--danger">Delete</button></div></div>`)}

  ${sec("Drawer (task detail)", `<aside class="pp-drawer pp-drawer--modal" style="width:320px"><div style="display:flex;justify-content:space-between;align-items:center"><strong>Task details</strong><button class="pp-icon-btn" aria-label="Close">${ICON.close}</button></div><div style="margin-top:16px">${field("Title",'value="Submit assignment"')}</div></aside>`)}

  ${sec("Toast", grid([
    cell("success", `<div class="pp-toast pp-toast--success" role="status">Task completed <button class="pp-btn pp-btn--ghost">Undo</button></div>`),
    cell("error", `<div class="pp-toast pp-toast--error" role="alert">Could not save. Your text is kept.</div>`),
    cell("warning", `<div class="pp-toast pp-toast--warning" role="status">Capacity warning: 120 of 180 minutes free before due date.</div>`),
  ]))}

  ${sec("Sidebar navigation", `<nav class="pp-sidebar" aria-label="Main">
    <a class="pp-nav-item" href="#">${ICON.today.replace("<svg", '<svg width="20" height="20" style="stroke:currentColor;stroke-width:1.75;fill:none"')}Today</a>
    <a class="pp-nav-item" aria-current="page" href="#">${ICON.tasks.replace("<svg", '<svg width="20" height="20" style="stroke:currentColor;stroke-width:1.75;fill:none"')}Tasks</a>
    <a class="pp-nav-item" href="#">${ICON.matrix.replace("<svg", '<svg width="20" height="20" style="stroke:currentColor;stroke-width:1.75;fill:none"')}Matrix</a>
    <a class="pp-nav-item" href="#">${ICON.schedule.replace("<svg", '<svg width="20" height="20" style="stroke:currentColor;stroke-width:1.75;fill:none"')}Schedule</a>
  </nav>`)}
</div>`;

const kbd = `
<section class="doc"><h2>Keyboard and focus behavior</h2>
<table><thead><tr><th>Component</th><th>Keys</th><th>Focus rule</th></tr></thead><tbody>
<tr><td>Button</td><td>Enter, Space activate</td><td>2px primary ring, 2px offset, never removed</td></tr>
<tr><td>Input</td><td>Tab in/out; Esc clears nothing</td><td>Same ring; error text linked via aria-describedby</td></tr>
<tr><td>Checkbox</td><td>Space toggles</td><td>Boundary uses control-border (never divider); completion offers Undo toast</td></tr>
<tr><td>Task row</td><td>Tab to checkbox, title, overflow; Enter on title opens detail; Delete key opens confirmation, never deletes directly</td><td>Opening a drawer moves focus to its title field; closing returns focus to the row</td></tr>
<tr><td>Dialog</td><td>Esc cancels; Tab cycles inside</td><td>Focus trapped; restores to the opener on close; initial focus on the safe action</td></tr>
<tr><td>Drawer</td><td>Esc closes when modal</td><td>Modal below the width where the list gets cramped; restores focus on close</td></tr>
<tr><td>Toast</td><td>Undo reachable by Tab</td><td>role=status for success, role=alert for errors; does not steal focus; no auto-dismiss while focused</td></tr>
<tr><td>Navigation</td><td>Arrow keys optional; Enter follows link</td><td>Active route marked with aria-current=page plus a bar, not color alone</td></tr>
<tr><td>Drag (matrix/schedule)</td><td>Every drag has a menu or keyboard alternative</td><td>Documented per feature in DC-013 / DC-018</td></tr>
</tbody></table>
<h2>Rules enforced</h2>
<ul>
<li>No gradients, no translucency, shadow only on dialog, popover, toast and modal drawer.</li>
<li>Hover and pressed states are derived from existing tokens (no new palette values); derived states only increase contrast.</li>
<li>Urgency and priority are always written in text; color is never the only signal.</li>
<li>Touch targets: 44 pt iOS, 48 dp Android (coarse pointers get 44px minimum on web). Mobile input text at 16 px or more.</li>
<li>Motion 120-180 ms; disabled under prefers-reduced-motion.</li>
</ul></section>`;

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan Pal component reference (DC-004)</title>
<style>${tokens}
${comps}
body{margin:0;background:#F4F5F7;font-family:var(--pp-font);}
.wrap{max-width:1180px;margin:0 auto;padding:32px;}
.head{margin-bottom:24px}.head h1{font-size:28px;line-height:36px;margin:0 0 4px;color:#242424}.head p{margin:0;color:#616161}
.themes{display:grid;grid-template-columns:1fr 1fr;gap:24px}
@media(max-width:1000px){.themes{grid-template-columns:1fr}}
.theme{border:1px solid #E0E0E0;border-radius:8px;padding:24px;background:var(--pp-canvas);color:var(--pp-text-primary)}
.theme[data-theme="dark"]{border-color:#454545}
.theme h2{margin:0 0 16px;font-size:18px;line-height:26px}
section{margin-bottom:24px}section h3{font-size:12px;line-height:18px;text-transform:uppercase;letter-spacing:.04em;color:var(--pp-text-secondary);margin:0 0 8px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;align-items:start}
.cell{background:var(--pp-surface);border:1px solid var(--pp-divider);border-radius:8px;padding:16px;display:grid;gap:8px;overflow:visible}
.cap{font-size:12px;line-height:18px;color:var(--pp-text-secondary)}
.rows{border:1px solid var(--pp-divider);border-radius:8px;overflow:hidden}
.doc{margin-top:32px;background:#fff;border:1px solid #E0E0E0;border-radius:8px;padding:24px;color:#242424}
.doc table{border-collapse:collapse;width:100%;margin-bottom:16px}.doc th,.doc td{border:1px solid #E0E0E0;padding:8px 12px;text-align:left;vertical-align:top;font-size:14px;line-height:22px}
.doc th{background:#FAFAFA}
</style></head><body><div class="wrap">
<div class="head"><h1>Plan Pal component reference</h1><p>DC-004 &middot; tokens v1.0.0 &middot; Visual Identity Spec v1.1 &middot; every state in light and dark. Static state classes (is-hover, is-focus) are for documentation only.</p></div>
<div class="themes">${panel("light")}${panel("dark")}</div>
${kbd}
</div></body></html>`;

writeFileSync(new URL("../docs/design/component-reference.html", import.meta.url), page);
console.log("wrote component-reference.html", page.length, "bytes");
