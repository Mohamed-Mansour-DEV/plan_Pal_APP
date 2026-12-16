# DC-028 · Visual and accessibility acceptance

Owner A · Reviewer C · Plan Pal Complete Product Delivery Specification v1.0, sections 3–8, section 12 visual and usability gate, and DC-028

Every screen group that is built is audited in the browser. The audit covers 1440, 768 and 390 px, the light and dark themes, and 200% zoom. Seven defects were found and fixed. The [acceptance record](../../design/acceptance/README.md) lists the coverage, the rules, the defects and the decisions for review.

Local repository `plan_Pal_APP-dc028`, branch `arda-dc-028`, base `da6a55ee79df78a7552aa4c075dfff00f15555d0` (DC-024). The tested commit is `c037e9f802075972eaaff4ebb7e5a3b7724ff110`. [Verification](verification.json) lists the changed paths, runtime, commands, results and screenshots. All fixes are CSS changes that use existing tokens and sizes, plus one focus-management change in the shell. No API, migration, schema, dependency, token or product-rule changes.

## Acceptance evidence

- **All screen groups at 390/768/1440:** [the live browser audit](../../../tests/e2e/acceptance-live.spec.ts) covers 26 views across DC-005 groups 1–14, plus the add-task drawer, the mobile menu, the error and offline states and the not-found page. It uses the built API, a disposable PostgreSQL database and local identity. Light runs at 1440, 768 and 390 px. Dark runs at 1440 and 390 px. One more run uses a 720 px viewport to stand in for 200% zoom. That makes 165 view checks. The [audit report](audit.json) records 0 issues.
- **No clipped labels or page overflow:** each view is checked for document overflow, clipped text, ellipsis and off-screen text.
- **Contrast verified:** the audit measures rendered contrast for every visible text element in both themes, including alpha blending. Normal text needs 4.5:1 and large text 3:1. The DC-004 token contrast report still applies to the token pairs.
- **No dead controls:** every enabled button has a handler or submits a form, and no link points to `#` or to an empty href. Placeholder actions are disabled and have an explanatory title.
- **Form labels and touch targets:** every control has an accessible name. At 390 px the browser emulates a touch device, and every enabled control is at least 44 px tall, which is the DC-004 web rule.
- **Keyboard/focus:** at 1440 px, Tab moves through all 26 views from the top. Every stop is visible and has a focus ring of at least 2 px. A separate test does the main flow with the keyboard only: skip link, open Add task, type a title and save it, complete the task with Space, then open Matrix. Focus moves to the Matrix heading.
- **Screenshots:** [137 screenshots](screenshots/) are named `<view>-<theme>-<width>.png`. Light screenshots are full page. Dark, drawer and menu screenshots show the viewport only.

## Defects found and fixed

1. On touch devices, inputs were 40 px tall instead of 44 px. A later `.pp-input` rule overrode the coarse-pointer rule in `components.css`. The coarse-pointer rule now comes after it. The DC-004 component reference was regenerated.
2. Navigation items in the mobile menu were 40 px tall on touch devices. They are now at least 44 px tall.
3. Title links in Matrix rows and Schedule blocks were only as tall as their text on touch devices. They now have a 44 px hit area.
4. The Today and Tasks summary links were under 44 px on touch devices. They now have a 44 px hit area.
5. The home link on the sign-in, sign-up and reset screens was 36 px tall. It is now 44 px tall on touch devices.
6. `<summary>` controls (New list, Manage list, Reason codes) showed no focus ring. `summary:focus-visible` now uses the shared 2 px ring.
7. Matrix, Schedule, Plan and Task detail show a loading state first. After a route change to one of them, focus stayed on the nav link because the heading did not exist yet. The shell now focuses the heading when it appears, unless the user has moved focus. Before this fix the keyboard test failed. After it the test passes.

## Shared decisions for review

At 768 px the full 224 px sidebar stays visible, because the DC-006 shell collapses it only below 768 px. Section 7 calls the tablet sidebar "collapsible". The layout at 768 px passes overflow and clipping checks, so it was left unchanged. Changing it would be a layout decision for C and the PO. The 44 px touch minimum applies only to coarse pointers. Desktop controls stay at 40 px, as section 7 specifies. Placeholder screens (plans, billing, wallet, referrals, templates, institution, privacy, help) are audited for layout, contrast and focus only. They have no feature behavior to accept. Zoom of 200% is checked as a 720 px CSS viewport.

## Reproduction and limits

Run `npm ci` and the [manifest commands](verification.json) with a loopback database URL in the process environment. Build before Playwright. For the browser run, set `CI=1`, `E2E_WEB_PORT=5195`, `ACCEPTANCE_SCREENSHOT_DIR=docs/evidence/dc028/screenshots` and `ACCEPTANCE_REPORT_DIR=docs/evidence/dc028`. Local fixtures need no paid provider. The optional live classification cases were skipped.

The project has no axe dependency, and none was added. The audit computes a documented subset of WCAG 2.2 AA from rendered styles, so it does not replace a full automated or manual audit. The DC-005 reference boards are not in the repository, so nothing compared the screenshots with them automatically. PO review of the actual screenshots, C's review and the three-user usability observation from section 12 are still pending. No screen reader, physical phone, Safari, Firefox or native client was tested. No publication was requested. Next step: C reviews the audit rules, the seven fixes and the 768 px sidebar decision, and the PO reviews the screenshots.
