# Plan Pal screen specification (DC-005)

111 states in 14 screen groups. Each state was drawn at desktop (1040 px) and mobile (390 px), light and dark, in a separate visual reference page that is not stored in this repository (see the DC-005 Jira card, SCRUM-10, for the link). Flow map: `docs/design/screen-flows.md`. Tokens and components: DC-004.

Status: draft for C review and owner visual approval. Allowances (150/300 AI calls, 20/40 audio minutes) and referral cap/expiry are proposals pending owner confirmation. Illustrative copy only.

## 1. Auth and account

Sign in, create an account, recover access, sign out. Core use never requires payment.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| AUTH-01 | Sign in | default | Card, Input x2, Button primary, Button ghost, Link | Email (required, email format), Password (required) | Sign in; Forgot password; Create account | Enter submits. Focus starts on Email. Inputs 16px on mobile. |
| AUTH-02 | Sign in failed | error | Banner (error, role=alert), Input invalid, Error text | Same as AUTH-01; error linked with aria-describedby | Sign in; Forgot password | Banner never says which field was wrong. Focus moves to the banner; the typed email is kept. After 5 failures show a wait message with the time left. |
| AUTH-03 | Signing in | loading | Button busy (aria-busy), Input disabled | Read-only while request runs | None (disabled) | Show after 300 ms only. Timeout 15 s returns to AUTH-02 variant with a network message. |
| AUTH-04 | Create account | default | Card, Input x3, Checkbox, Button primary | Name, Email, Password (min 10), Terms consent (required, unchecked by default) | Create account; Sign in instead | Consent is a separate unchecked box. Free plan is created; no payment step. |
| AUTH-05 | Create account errors | error | Input invalid, Error text | Inline errors per field; email-taken shown as a banner with Sign in link | Create account | Validate on blur and on submit. Focus moves to the first invalid field. |
| AUTH-06 | Reset password | default | Card, Input, Button | Email | Send link; Back to sign in | Same confirmation text whether or not the account exists (no account enumeration). Resend allowed after 60 s. |
| AUTH-07 | Reset link sent | success | Banner (ok), Button disabled with countdown text | None | Back to sign in; Resend (after 60 s) | Countdown announced politely, not every second. |
| ACC-01 | Account | default | Card x3, Input, Button, Button danger | Name (editable), Email (read-only here) | Save; Change password; Sign out; Delete account | Delete opens a confirm dialog (SET-04) that asks the user to type the word DELETE. |
| ACC-02 | Session expired | conflict | Card, Button primary | None | Sign in again | Local draft is preserved; after sign-in the user returns to the same screen. |

## 2. Onboarding

Four short steps, all skippable. Ends on Today with the free manual flow ready; no paywall.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| ONB-01 | Welcome and goal | default | Card, Radio group, Button primary, Button ghost | Goal (single choice, optional) | Continue; Skip | Choice only picks a starter template (DC templates group). Never gates features. |
| ONB-02 | Working hours | default | Input x3, Button | Start, End (end after start), Time zone (default from device) | Back; Continue; Skip | Skipping uses 09:00–17:00 weekdays. |
| ONB-03 | Working hours invalid | error | Input invalid, Error text | Start, End | Continue disabled until valid | Error linked to End field; focus moves to it on submit. |
| ONB-04 | First tasks | default | Input x n, Button ghost | Task titles (optional, up to 5) | Add another; Continue; Skip | Tasks are created as manual, unclassified. Voice and AI are not offered here. |
| ONB-05 | Notifications and ready | default | Switch x2, Banner info, Button primary | Reminder on/off, Tips on/off | Back; Open Today | Banner is informational, no price, no upsell button. |
| ONB-06 | Preparing workspace | loading | Card, Button busy | None | None | If setup fails, show retry banner and keep local data. |

## 3. Today, Tasks, Lists

Primary daily surface. Full manual flow works free: add, edit, complete, prioritise, build schedule.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| TSK-01 | Today with tasks | default | Sidebar, Header, Row x n, Tag, Button, Button ghost, Bottom nav (mobile) | Quick add in header | Add task; Build schedule (free); Classify with AI (paid); row actions | Build schedule is free and never labelled Pro. Classify with AI shows a lock hint and opens PAY-03 when not subscribed. Unclassified tasks show 'Needs clarification'. |
| TSK-02 | Today empty (new user) | empty | Empty state, Button primary, Button | None | Add task; Browse templates | One primary action only. No ad here. |
| TSK-03 | Today complete | empty | Empty state | None | Plan tomorrow; Add task | Plain text, no celebration animation under reduced motion. |
| TSK-04 | Loading list | loading | Skeleton rows (static, no shimmer) | None | None | Skeleton uses surface/divider tokens, no animation. Region has aria-busy. |
| TSK-05 | Load failed | error | Banner error + action, Row | None | Try again | Cached tasks stay usable offline; edits queue for sync. |
| TSK-06 | Tasks list (all) | default | Tabs, Row x n, Tag | Filter tabs, sort menu, search | Row open; complete checkbox; more menu | Selected row uses aria-current. Row opens Task detail (DET-01): drawer on desktop, full screen on mobile. |
| TSK-07 | Quick add | default | Drawer (desktop) / Bottom sheet (mobile), Input x3, Button | Title (required), Due, List | Add task; Cancel | Focus trapped; Escape closes; focus returns to Add task button. Mobile sheet title input 16px. |
| TSK-08 | Add task error | error | Input invalid | Title | Add task | Empty title blocked; error announced. |
| TSK-09 | Row actions menu | default | Menu, Menu item, Row | None | Edit; Move; Set priority; Duplicate; Delete | Arrow keys move, Escape closes. Delete asks to confirm only for lists, not tasks (undo toast instead). |
| TSK-10 | Task deleted with undo | success | Toast success + Undo | None | Undo | Toast stays 8 s, pauses on hover/focus; also reachable by keyboard. |
| LST-01 | List view | default | Row, Button, Button danger | List name | Rename; Delete list | Delete list opens confirm dialog showing task count; tasks move to Inbox or are deleted by choice. |
| LST-02 | Empty list | empty | Empty state | None | Add task |  |
| LST-03 | New list | default | Dialog, Input, Button | Name (required, max 60, unique) | Create list; Cancel | Duplicate name shows inline error. |
| LST-04 | Sync conflict | conflict | Banner warn + two actions, Row | Per-field choice in Task detail | Keep mine; Use other | Never overwrite silently. Last choice is undoable for 8 s. |

## 4. Task detail

Edit one task. Drawer on desktop, full-screen route on mobile.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| DET-01 | Task detail | default | Drawer (modal) / full screen, Input, Textarea, Select, Button, Button danger | Title (req), Notes, Due, Estimate, List, Priority (manual, 4 quadrants) | Save; Delete; Close | Priority is a manual field; it works without AI. Autosave off; Save is explicit. Escape asks to discard if dirty. |
| DET-02 | Validation error | error | Input invalid | Title | Save | Focus on first invalid field. |
| DET-03 | Unclassified, needs clarification | default | Banner info + action | Priority empty | Ask AI (opens PAY-03 if free); Save | Unclassified tasks never get a default quadrant. |
| DET-04 | Edit conflict | conflict | Banner warn | Due (differs) | Keep mine; Use other | Differing fields are highlighted with text label, not colour only. |
| DET-05 | Discard changes | default | Dialog | None | Discard; Keep editing | Initial focus on Keep editing (safe action). |
| DET-06 | Loading task | loading | Drawer/Sheet, Skeleton (static) | None | Close | Opens instantly with cached title; fields fill in. Close stays available. |

## 5. Eisenhower Matrix

Manual priority view. Move tasks between four quadrants by menu or drag. AI only suggests, never moves.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| MTX-01 | Matrix | default | Quadrant panel x4, Row, Tag text label | None | Move to quadrant (menu); drag (optional) | Quadrant names always shown as text. Drag has a keyboard alternative: row menu 'Move to…'. Mobile: quadrants stack vertically. |
| MTX-02 | Matrix empty | empty | Empty state | None | Add task |  |
| MTX-03 | Move to quadrant | default | Menu | Quadrant | Choose quadrant | Result announced: 'Moved to Q2 Schedule'. Undo toast. |
| MTX-04 | Unclassified needs clarification | default | Card, Row, Button | None | Set one by one (free); Classify with AI (paid) | Free path is first and primary. AI is secondary and shows a lock hint when not subscribed. |
| MTX-05 | AI suggestion to confirm | default | Card, Row with reason, Button | Per-row accept checkbox | Apply selected; Dismiss | Reason text shown for every suggestion. Nothing moves without apply. |
| MTX-06 | AI classify failed | error | Banner error + two actions | None | Try again; Set manually | Failed calls are not counted against allowance. |

## 6. Schedule

Week view of planned blocks. Build schedule is a free feature and never labelled Pro. Mobile shows an agenda list.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| SCH-01 | Week schedule | default | Week grid / Agenda list (mobile), Block, Button | Week navigation, availability | Build schedule (free); Availability; Today | Blocks show source as text (Auto/Manual/Proposed), not colour only. Mobile replaces grid with day agenda. Tab order: day, then block. |
| SCH-02 | No schedule yet | empty | Empty state | None | Build schedule; Add task | If no tasks exist, primary becomes Add task. |
| SCH-03 | No tasks to schedule | empty | Empty state | None | Add task |  |
| SCH-04 | Availability | default | Drawer/Sheet, Input, Switch | Start, End, Weekends, per-day overrides | Save; Cancel | Saving never reschedules by itself; it offers Build schedule. |
| SCH-05 | Overlap conflict | conflict | Banner warn, Block (conflict) | None | Resolve | Conflict marked with text 'Conflict' and border style, not colour only. Manual blocks are never moved automatically. |
| SCH-06 | Build failed | error | Banner error + action | None | Try again | Existing schedule is untouched on failure. |
| SCH-07 | Block detail | default | Drawer/Sheet, Key-value, Button | Lock time (makes block manual) | Lock time; Unschedule; Open task | Locked blocks are skipped by Build schedule. |

## 7. Plan preview

Review a proposed schedule before it is applied. Nothing changes until the user confirms.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| PLN-01 | Preview | default | Banner info, Week grid/Agenda, Button | None | Apply plan; Discard; Why this plan | Change summary stated in text. Proposed = dashed, Moved = double border plus label. |
| PLN-02 | Why this plan | default | Drawer/Sheet, Row with reason | None | Close | Every change has a plain-language reason. |
| PLN-03 | Cannot fit all tasks | conflict | Banner warn, Card, Row, Button | None | Extend hours; Apply what fits; Discard | Never silently drop tasks. Options are explicit. |
| PLN-04 | Building | loading | Card, Button busy | None | Cancel | Cancelable. Result announced when ready. |
| PLN-05 | Applied | success | Toast success + Undo | None | Undo | Undo restores the previous schedule. |

## 8. AI and voice

Paid features. AI classifies and suggests; voice captures tasks. Both show a preview before anything is saved. Free users see a clear lock state and the free alternative.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| AI-01 | AI classify preview | default | Card, Row with reason, Meter, Button | Per-row accept | Apply selected; Cancel | Usage meter always visible before use. Nothing is saved until apply. |
| AI-02 | Clarification question | default | Card, Textarea, Button | Free-text answer (optional) | Continue; Set manually | Unclear tasks stay 'Needs clarification' if skipped. |
| AI-03 | AI locked (free plan) | locked | Card, Button | None | See plans (PAY-03); Set priorities manually | Free path offered first-class. No countdown, no pressure copy. |
| AI-04 | Allowance reached | error | Banner warn, Meter | None | Upgrade; Set priorities manually | Allowance: 150 (Pro) / 300 (Pro Plus) calls, proposed. Reset date stated. |
| AI-05 | AI unavailable | error | Banner error | None | Try again; Set manually | Core app unaffected. |
| VOI-01 | Voice ready | default | Card, Mic button (72px), Meter | Microphone permission | Start recording | Mic button has text label for assistive tech. Shows audio allowance 20/40 min (proposed). |
| VOI-02 | Recording | default | Card, timer, Button | None | Stop; Cancel | State change announced once ('Recording started'), timer not read every second. Max 2 minutes per clip. |
| VOI-03 | Voice preview | default | Card, Textarea (editable transcript), Row | Transcript (editable), parsed tasks | Save tasks; Re-record; Cancel | Transcript editable; tasks saved only after confirm. Priority left unclassified. |
| VOI-04 | Mic permission denied | error | Banner error | None | Add task by typing | Typed path always available. |
| VOI-05 | Voice locked (free plan) | locked | Card, Button | None | See plans; Add task by typing |  |
| VOI-06 | Audio allowance reached | error | Banner warn, Meter | None | Upgrade; Add by typing |  |

## 9. Pricing and billing

Free is a complete product. Prices shown are USD reference; real prices come from the store in the user's currency.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| PAY-01 | Plans | default | Card x3, Button, Hint | None (monthly and yearly prices are both shown on each card) | Choose Pro; Choose Pro Plus | Free column first. Equal visual weight; no 'best value' badge. USD reference: Pro $14.99/mo or $139.99/yr, Pro Plus $29.99/mo or $279.99/yr. |
| PAY-02 | Compare features | default | Table with scope headers | None | None | Yes/No as text, never icons alone. Table scrolls horizontally on mobile with visible scroll hint. |
| PAY-03 | Upgrade from locked feature | default | Dialog, Button | None | See plans; Not now | Initial focus on Not now. Dismissal remembered for the session; no repeated nag. |
| PAY-04 | Checkout hand-off | default | Dialog, Button | None | Continue; Cancel | No card or payment fields inside Plan Pal; payment is handled by the store/provider. |
| PAY-05 | Confirming purchase | loading | Card, Button busy | None | None | Non-blocking; entitlement updates when confirmed. |
| PAY-06 | Purchase success | success | Banner ok, Card, Key-value | None | Manage subscription; Restore purchase | Manage opens the store's subscription page. |
| PAY-07 | Payment failed | error | Banner error | None | Try again; See plans | No account loss; free features stay. |
| PAY-08 | Renewal problem (grace) | conflict | Banner warn | None | Open store | Grace period shown with exact date. After it ends the account reverts to Free; data is kept. |
| PAY-09 | Cancel subscription | default | Dialog, Button danger | None | Cancel subscription; Keep Pro | One confirm step, clear end date, no dark patterns. Initial focus Keep Pro. |
| PAY-10 | Store prices unavailable | error | Banner warn, Card | None | Try again | Paid plan cards are hidden until real store prices load; never show guessed prices. |

## 10. Wallet and referrals

Credit earned from referrals, applied to one billing period only. Rules stated in plain text; cap and expiry are proposed pending owner confirmation.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| WAL-01 | Wallet | default | Card, Key-value, Button | None | View history | Discount: 10% for first friend, +2 percentage points per extra qualified friend, one billing period only. Cap and expiry proposed. |
| WAL-02 | Wallet empty | empty | Empty state | None | Invite friends |  |
| WAL-03 | History | default | Table | None | None | Each entry names its cause. |
| REF-01 | Invite friends | default | Card, Input read-only, Button | Referral link (read-only) | Copy link; Share | Copy confirmed with toast and live-region text. Rules shown before sharing. |
| REF-02 | Link copied | success | Toast success | None | None |  |
| REF-03 | Friend status | default | Row | None | None | Privacy: no email addresses of friends shown. |
| REF-04 | Code not valid | error | Input invalid | Referral code | Apply; Continue without code | Self-referral and reuse give the same neutral message. |

## 11. Templates

Starter task sets. Free to browse and apply; applying creates normal editable tasks.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| TPL-01 | Template gallery | default | Tabs, Card, Button | Category tabs, search | Preview; Use template | All templates free. No locked cards. |
| TPL-02 | Template preview | default | Drawer/Sheet, Row, Button | Target list | Add to list; Close | Preview shows exactly what will be created. |
| TPL-03 | Template applied | success | Banner ok | None | Open list | Undo available 8 s. |
| TPL-04 | No results | empty | Empty state | Search | Clear search |  |
| TPL-05 | Save as template | default | Dialog, Input | Name (required) | Save; Cancel | Saves titles, estimates and lists; not dates or notes with personal data unless chosen. |

## 12. Institution

Organisation accounts for schools and companies. Roles: owner, admin, billing, member. Admins see aggregate usage only, never task content.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| INS-01 | Overview | default | Card, Key-value, Banner info, Button | None | Invite members; Manage roles | Privacy rule is stated on screen. |
| INS-02 | Members | default | Table, Button | Role select per row (owner/admin/billing/member) | Invite members; change role; remove | At least one owner is always required; removing the last owner is blocked. |
| INS-03 | Invite | default | Drawer/Sheet, Textarea, Select | Emails (required), Role | Send invites; Cancel | Invalid emails listed inline. Seat limit checked before send. |
| INS-04 | No seats left | error | Banner error | None | Add seats (billing role only) | Non-billing admins see 'Ask your billing contact'. |
| INS-05 | Usage (aggregate) | default | Card, Meter | Period | None | Aggregate only by design. |
| INS-06 | Remove member | default | Dialog, Button danger | None | Remove; Cancel | Initial focus Cancel. |
| INS-07 | Not allowed | error | Banner error, Empty state | None | None | Controls hidden, not just disabled, for roles without access. |
| INS-08 | No members yet | empty | Empty state | None | Invite members |  |

## 13. Ads and privacy

One labelled, non-rewarded ad placement on free accounts in a non-critical area. Never in rows, editor, voice, matrix, plan preview or payment. No ads for paid tiers.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| ADS-01 | Ad placement (free) | default | Ad container (labelled), Template cards | None | Ad info; Go ad-free | One placement, at the bottom of the Templates gallery (a browse area, not a work area); never on Today, Tasks, Matrix, Schedule or any editor. Fixed height so layout does not jump. Clearly labelled 'Advertisement'. |
| ADS-02 | No ads (paid) | default | Template cards | None | None | No ad container and no empty gap for paid tiers. |
| ADS-03 | Ad info | default | Dialog, Button | None | Manage privacy; Close | States clearly that task content is not used for ads. |
| ADS-04 | Ad load failed | default | None | None | None | If the ad fails or is blocked the slot collapses silently. No error shown, no 'disable your ad blocker' message. |
| PRV-01 | Consent banner | default | Card region, Button x3 | None | Accept; Reject; Manage | Accept and Reject have equal weight and prominence. Not blocking the app. |
| PRV-02 | Privacy settings | default | Card, Switch, Button | Ads personalisation, Analytics (default off) | Export; Delete | Defaults are off. Changes apply immediately and are saved. |
| PRV-03 | Export requested | success | Banner ok | None | None |  |
| PRV-04 | Setting not saved | error | Banner error, Switch | Ads personalisation | Try again | Failure falls back to the most private value. |

## 14. Settings and help

App preferences, notifications, appearance, accessibility, help and feedback.

| ID | State | Kind | Components | Fields | CTAs | Behaviour |
|---|---|---|---|---|---|---|
| SET-01 | Settings home | default | List rows | None | Open section | Mobile: master list then detail screen with Back. |
| SET-02 | Appearance | default | Radio group, Switch | Theme (light/dark/system), Reduce motion | None | Applies immediately; persisted per account and device. |
| SET-03 | Notifications | default | Switch x3 | Per-type on/off, time | None | Permission request is explained first, then the system prompt. |
| SET-04 | Delete account confirm | default | Dialog, Input, Button danger (disabled until typed) | Confirmation word | Delete account; Cancel | Active subscription: dialog also states it must be cancelled in the store. |
| SET-05 | Setting not saved | error | Banner error, Switch | Any setting | Try again | Control reverts to its last saved value. |
| HLP-01 | Help | default | Card, Row, Button | Search help | Contact support; Send feedback |  |
| HLP-02 | Send feedback | default | Drawer/Sheet, Textarea, Switch | Message (required) | Send; Cancel | No task content attached automatically. |
| HLP-03 | Offline | error | Banner warn | None | None | AI, voice, billing show a disabled state with the reason 'Needs internet'. |
| HLP-04 | Not found / error page | default | Card, Button | None | Open Today | Same pattern for 500 with a retry button. |
