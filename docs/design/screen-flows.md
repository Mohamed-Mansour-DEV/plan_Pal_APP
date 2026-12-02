# Plan Pal flow and state map (DC-005)

State IDs refer to `docs/design/screen-spec.md`.

## 1. Manual capture to schedule (free)
```mermaid
flowchart LR
  TSK01[TSK-01 Today] -->|Add task| TSK07[TSK-07 Quick add]
  TSK07 -->|empty title| TSK08[TSK-08 Error]
  TSK08 --> TSK07
  TSK07 -->|saved, unclassified| DET03[DET-03 Needs clarification]
  DET03 -->|choose quadrant| MTX01[MTX-01 Matrix]
  DET03 -->|Ask AI, free| AI03[AI-03 Locked]
  TSK01 -->|Build schedule| PLN04[PLN-04 Building]
  PLN04 -->|ok| PLN01[PLN-01 Preview]
  PLN04 -->|fail| SCH06[SCH-06 Build failed]
  PLN04 -->|does not fit| PLN03[PLN-03 Cannot fit]
  PLN01 -->|Apply| PLN05[PLN-05 Applied] --> SCH01[SCH-01 Week]
  PLN01 -->|Discard| TSK01
```

## 2. Classification clarification (paid)
```mermaid
flowchart LR
  MTX04[MTX-04 Unclassified] -->|Classify with AI| Q{Subscribed?}
  Q -->|no| AI03[AI-03 Locked] -->|See plans| PAY01[PAY-01 Plans]
  AI03 -->|Set manually| MTX03[MTX-03 Move to quadrant]
  Q -->|yes, allowance left| AI02[AI-02 Clarify] --> AI01[AI-01 Preview]
  Q -->|yes, allowance used| AI04[AI-04 Allowance reached]
  AI01 -->|Apply selected| MTX01[MTX-01 Matrix]
  AI01 -->|service down| AI05[AI-05 Unavailable]
```

## 3. Voice (paid)
```mermaid
flowchart LR
  VOI01[VOI-01 Ready] -->|Start| VOI02[VOI-02 Recording] -->|Stop| VOI03[VOI-03 Preview]
  VOI01 -->|denied| VOI04[VOI-04 Mic denied]
  VOI01 -->|free| VOI05[VOI-05 Locked]
  VOI01 -->|minutes used| VOI06[VOI-06 Allowance reached]
  VOI03 -->|Save tasks| TSK01[TSK-01 Today]
  VOI03 -->|Re-record| VOI02
```

## 4. Purchase
```mermaid
flowchart LR
  PAY01[PAY-01 Plans] --> PAY04[PAY-04 Store hand-off] --> PAY05[PAY-05 Confirming]
  PAY05 -->|ok| PAY06[PAY-06 Success]
  PAY05 -->|fail| PAY07[PAY-07 Payment failed] --> PAY01
  PAY06 -->|renewal fails| PAY08[PAY-08 Grace period]
  PAY06 -->|cancel| PAY09[PAY-09 Cancel] --> PAY01
```

## Drawer, sheet and focus rules
| Surface | Desktop | Mobile | Open | Close and focus return |
|---|---|---|---|---|
| Task detail, Add task, Availability, Block detail, Why this plan, Invite, Feedback | Right drawer 320–480 px, modal | Bottom sheet or full screen | Focus moves to first field or heading | Escape, close button or scrim; focus returns to the trigger |
| Confirm dialogs | Centered dialog, modal | Centered dialog | Focus on the safe action (Cancel/Keep) | Escape = cancel; focus returns to trigger |
| Menus | Popover | Popover or sheet | Focus first item | Escape; arrow keys move; focus returns |
| Toasts | Bottom-left, status role | Above bottom nav | Not focus-stealing | Auto-dismiss 8 s, paused on hover or focus |
| Dirty form + close | Discard dialog (DET-05) | Same | | |

Background content is inert while a modal surface is open. Scrim is opaque canvas colour (no translucency in this design system).
