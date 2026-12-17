# Store assets and review dossier (DC-043)

Drafts and sources for the store listings. Public publication remains an owner
action.

| Item | File | State |
|---|---|---|
| Listing text (Apple + Google, with character counts) | `metadata/en-US.md` | Draft, limits checked |
| Reviewer instructions and review-account template | `review-instructions.md` | Template, owner fills account |
| Claims checklist | `claims-checklist.md` | Written, nothing VERIFIED yet |
| App icon source (1024x1024, flat, opaque) | `icon/icon.svg` | Source only |
| Splash artwork source | `icon/splash.svg` | Source only |
| Screenshots | this file, below | Not captured (needs device build) |
| Support / privacy / deletion links | this file, below | Not live (no hosting) |

## Icon and splash

Flat shapes from `docs/design/tokens.json` colours (primary #0F6CBD, white).
No gradients, no transparency in the icon, no purple, no third-party marks or
Microsoft imagery. Export to PNG at 1024x1024 (App Store requires no alpha
channel; Play requires 512x512) and wire into `apps/mobile/app.config.ts`
(`icon`, splash via `expo-splash-screen`) as part of the release-candidate
change; that wiring is intentionally not done here because it changes the
native build and belongs with DC-042.

## Screenshot plan (capture on the release candidate only)

Capture real screens from the shipped native UI; no mock-ups. Sizes are
re-checked by the owner in the consoles because store requirements change.

1. Today with several tasks
2. Matrix: four groups
3. Command panel with a proposed change before Confirm
4. Task detail or edit
5. Privacy / data request screen
6. (Only if shipped) voice command review

Per store: iPhone large display size set, iPad if iPad is supported, Android
phone set. Dark-mode shot is optional.

## Links (all must be accessible before submission)

| Link | Needed by | URL |
|---|---|---|
| Support | Apple, Google | `<OWNER: after DC-044/DC-032 hosting>` |
| Privacy policy | Apple, Google | `<OWNER: after hosting>` |
| Account deletion web page | Google (required) | `<OWNER: DC-040 public request page>` |
| Marketing URL | Apple (optional) | `<OWNER: optional>` |

## Feature demo

Short screen recording of the Today and command-panel Confirm flow on the
release candidate: `<OWNER: record on device>`.
