# Store listing draft (English, en-US)

Status: DRAFT for owner review. Written only from features that exist on the
integration branches; every line is re-checked against the real release
candidate (DC-042) before submission. See `../claims-checklist.md`.

Limits are the published store limits at time of writing; the owner re-checks
them in App Store Connect and Play Console (dimension and length checks are
owner actions, see `../README.md`).

## Apple App Store

| Field | Limit | Text |
|---|---|---|
| Name | 30 | Plan Pal |
| Subtitle | 30 | Plan your day by priority |
| Promotional text | 170 | Sort tasks into four clear groups, see what matters today, and confirm every change before it is saved. |
| Keywords | 100 | planner,tasks,priority,matrix,today,schedule,to-do,focus,organize,daily |

### Description (limit 4000)

```
Plan Pal helps you decide what to do first.

Every task sits in one of four groups:
- Do first
- Schedule
- Handle quickly
- Consider later

The Today screen shows what needs your attention now, so you can start without
sorting through a long list.

Type what you want in plain words, such as adding or moving a task. Plan Pal
shows you the proposed change and nothing is saved until you confirm it. If a
suggestion is out of date, you are asked to start again instead of saving a
wrong change.

Your data stays yours. You can ask for your data to be exported or your account
to be deleted from within the app or from the support page.

Plan Pal is a plain, fast planner with system fonts, light and dark appearance,
and support for larger text sizes.

Support: see the support link on this page.
Privacy: see the privacy policy link on this page.
```

### What's New (limit 4000)

```
First release.
```

## Google Play

| Field | Limit | Text |
|---|---|---|
| App name | 30 | Plan Pal |
| Short description | 80 | Plan your day in four priority groups and confirm every change. |

### Full description (limit 4000)

Use the same text as the Apple description above, with the last two lines
(support and privacy) replaced by the Play Console store-listing contact fields.

## Optional paragraphs (add ONLY if the release candidate really ships it)

- Voice commands: "Speak a command and review it before it is saved."
  Condition: DC-038 voice is accepted on a real device with the live service
  (currently NOT RUN, owner-blocked).
- Accounts and sync across devices. Condition: DC-044 hosted environment exists.

## Not allowed in any listing text

No "Microsoft", "Fluent", "To Do", "Planner", "Outlook" or any other Microsoft
product name or logo; no claim of billing, ads, offline sync, team sharing,
widgets, calendar sync or any feature not in `../claims-checklist.md`.
