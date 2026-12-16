# DC-028 visual and accessibility acceptance

Owner A · Reviewer C · Blueprint section 7, section 12 visual and usability gate, DC-004 tokens, DC-005 screen specification.

This record covers the web client as built on branch `arda-dc-028`. The checks run in [`tests/e2e/acceptance-live.spec.ts`](../../../tests/e2e/acceptance-live.spec.ts). That browser test uses the built API, a disposable PostgreSQL database and the local identity provider. Screenshots, the audit report and the logs are in [`docs/evidence/dc028`](../../evidence/dc028/handoff.md).

## Coverage

Each view is opened at 1440, 768 and 390 px in the light theme, and at 1440 and 390 px in the dark theme. Every view is also opened at 1440 px with 200% zoom, which gives a 720 × 450 CSS viewport. At 390 px the browser emulates a touch device, so the coarse-pointer rules apply.

| DC-005 group | Views audited |
|---|---|
| 1 Auth and account | sign-in, sign-up, reset-password (signed out); account |
| 2 Onboarding | onboarding |
| 3 Today, Tasks, Lists | today, tasks, list (a real private list with four tasks) |
| 4 Task detail | task-detail |
| 5 Matrix | matrix (one task per quadrant plus one that needs clarification) |
| 6 Schedule | schedule |
| 7 Plan preview | plan |
| 8 AI and voice | ai, voice |
| 9 Pricing and billing | plans, billing, state-error (`/billing?state=error`) |
| 10 Wallet and referrals | wallet, referrals, state-offline (`/wallet?state=offline`) |
| 11 Templates | templates |
| 12 Institution | institution |
| 13 Ads and privacy | privacy |
| 14 Settings and help | settings, help |
| Shell | add-task drawer; mobile menu at 390 px; not-found page |

## Rules checked on every view

The project has no axe dependency, and this ticket adds none. The audit computes the following rules from rendered styles in Chrome:

- **Page overflow:** the document is no wider than the viewport.
- **Clipped or off-screen text:** no element with its own text is clipped by overflow or ellipsis. No text lies off screen, except inside an intended scroll container.
- **Contrast:** every visible text element is measured against its effective background, including alpha blending. Normal text needs at least 4.5:1. Large text (24 px, or 18.66 px bold) needs at least 3:1. Disabled controls are exempt, as WCAG allows.
- **Accessible names:** every link, button, field and focusable element has a name, from `aria-label`, `aria-labelledby`, a `<label>`, a title or its text. A placeholder alone does not count.
- **Dead controls:** an enabled button has a click handler or submits a form. No link points to `#` or to an empty href. Buttons for features that are not built yet are disabled and have an explanatory title. They are not counted as dead.
- **Touch targets (390 px, coarse pointer):** every enabled control, or its label or hit area, is at least 44 px tall. Inline links inside a sentence are exempt.
- **Focus (1440 px light):** Tab moves through the whole page from the top. Each stop is visible and shows a focus ring of at least 2 px.
- **Modal scope:** while a modal dialog is open, only the dialog is audited, because the page behind it is inert.

A separate test completes the main task flow with the keyboard only. The skip link is the first stop. Tab reaches the **Add task** button, and Enter opens the drawer with focus in the title field. Typing a title and pressing Enter saves the task. Space completes the task from its checkbox. Enter on the Matrix link opens that page, and focus moves to its heading.

## Defects found and fixed

All fixes use existing tokens and sizes. No token, product rule, API, schema or dependency changed.

| # | Defect | Where | Fix |
|---|---|---|---|
| 1 | On touch devices, `.pp-input` stayed 40 px tall instead of 44 px. The base `.pp-input` rule came after the coarse-pointer rule and overrode it (account and onboarding fields). | `apps/web/src/styles/components.css` | The coarse-pointer rule now comes after the base input and navigation rules. The DC-004 component reference was regenerated with `scripts/build-reference.mjs`. |
| 2 | Navigation items in the mobile menu were 40 px tall on touch devices. | `components.css` | Added `.pp-nav-item { min-height: 44px }` to the coarse-pointer rule. |
| 3 | Task title links in Matrix rows and Schedule blocks had a hit area only as tall as their text. | `features/matrix/matrix.css`, `features/planner/planner.css` | On coarse pointers the title link is a flex box at least 44 px tall. |
| 4 | The workspace summary links (Needs clarification, Open schedule) were standalone targets under 44 px. | `features/tasks/tasks.css` | On coarse pointers they are at least 44 px tall. |
| 5 | The Plan Pal home link on the sign-in, sign-up and reset screens was 36 px tall. | `styles/identity.css` | On coarse pointers it is at least 44 px tall. |
| 6 | `<summary>` disclosure controls (New list, Manage list, Reason codes) had no visible focus ring. | `styles/base.css` | Added `summary:focus-visible` to the shared 2 px focus-ring rule. |
| 7 | After a route change, focus stayed on the navigation link when the page loaded data first (Matrix, Schedule, Plan, Task detail). The heading did not exist when the shell tried to focus it. | `components/AppShell.tsx` | The shell still focuses the heading after one frame. If no heading exists yet, it focuses the heading when it appears, within 10 seconds, unless the user has already moved focus. |

## Results

The final audit report is [`docs/evidence/dc028/audit.json`](../../evidence/dc028/audit.json). It contains the issue list and the number of controls and focus stops for each view. [Verification](../../evidence/dc028/verification.json) has the run results.

## Shared decisions for review (C, PO)

1. **768 px keeps the full sidebar.** Section 7 says the tablet sidebar is "collapsible". The shell from DC-006 collapses it below 768 px only. At 768 px the 224 px sidebar and the list fit without overflow or clipping, so the layout was not changed. Collapsing at 768 px would be a layout change outside this ticket.
2. **Touch-target rule on the web.** The audit applies the DC-004 rule, "coarse pointers get 44px minimum on web", only under a touch emulation at 390 px. Desktop pointers keep 40 px controls, as section 7 specifies.
3. **Placeholder screens.** Plans, billing, wallet, referrals, templates, institution, privacy and help are still placeholder states from DC-006. Their unbuilt actions are disabled and say so. The audit covers their layout, contrast, focus and states, but not features that do not exist yet.
4. **Zoom.** Browser zoom of 200% is checked as a 720 px CSS viewport at the same layout rules. Real zoom and text-only scaling in each browser were not tested separately.

## Not covered

- PO review of the actual screenshots, and the three-user usability observation in section 12, have not happened yet. These need people and cannot be automated here.
- No comparison with the DC-005 reference boards was automated, because those boards are not stored in this repository. Reviewers need to compare the screenshots with the boards by eye.
- No screen reader, physical phone, Safari or Firefox was tested. Native clients are out of scope for this web build.
- The audit checks a subset of WCAG 2.2 AA. It does not replace a full axe or manual audit.
