# DC-048 cost model

> **Every number below is an ASSUMPTION, not a measurement and not a quote.** Prices are placeholders from the
> price book `assumed-2026-12-01` (`apps/api/src/modules/usage/pricing.ts`). Usage per account and the paid share are planning guesses.
> The owner must replace prices with the provider's current published prices and the real contract, then re-run `npm run cost:model`.
> Infrastructure, support, payment fees and taxes are not included. Currency: USD (assumed).

## Assumed prices (placeholders)

| unit | price per 1,000,000 units | effective from | status |
|---|---:|---|---|
| input_token | 2.5 USD | 2026-12-01 | ASSUMED, not a vendor price |
| output_token | 10 USD | 2026-12-01 | ASSUMED, not a vendor price |
| audio_second | 100 USD | 2026-12-01 | ASSUMED, not a vendor price |
| ai_job | 0 USD | 2026-12-01 | ASSUMED, not a vendor price |

## Assumed usage of one paid account per month

| feature | calls | per call | status |
|---|---:|---|---|
| AI commands | 120 | 900 input + 250 output tokens | ASSUMED |
| Voice | 40 | 8 audio seconds | ASSUMED |
| Classification jobs | 300 | 3000 input + 700 output tokens | ASSUMED |

Per paid account per month: 1,008,000 input tokens, 240,000 output tokens, 320 audio seconds, 460 AI jobs = **$4.95** (computed from the assumptions above).
Free accounts: no AI features, so no provider cost (assumption from the product rules, Execution Blueprint section 21).

## Monthly cost scenarios (ASSUMED)

Base case: 5% of accounts are paid. The other rows are sensitivity. "Demand" is what the assumed usage would cost; "capped" is the most the global limits allow.

| accounts | paid share | paid accounts | demand per month | capped by global limits | exceeds global cap |
|---:|---:|---:|---:|---:|---|
| 100,000 | 2% | 2,000 | $9,904.00 | $9,904.00 | no |
| 100,000 | 5% (base) | 5,000 | $24,760.00 | $24,760.00 | no |
| 100,000 | 10% | 10,000 | $49,520.00 | $47,607.69 | yes |
| 1,000,000 | 2% | 20,000 | $99,040.00 | $47,607.69 | yes |
| 1,000,000 | 5% (base) | 50,000 | $247,600.00 | $47,607.69 | yes |
| 1,000,000 | 10% | 100,000 | $495,200.00 | $47,607.69 | yes |
| 10,000,000 | 2% | 200,000 | $990,400.00 | $47,607.69 | yes |
| 10,000,000 | 5% (base) | 500,000 | $2,476,000.00 | $47,607.69 | yes |
| 10,000,000 | 10% | 1,000,000 | $4,952,000.00 | $47,607.69 | yes |

## What the limits bound (ASSUMED defaults, not approved quotas)

- Per owner per UTC day: 500 AI jobs, 500,000 tokens, 1,800 audio seconds. Worst case one paid account at its quota every day for 30 days: $64.53.
- Global per UTC day: 150,000 AI jobs, 400,000,000 tokens, 100,000 audio seconds. Worst case for the whole system over 30 days: $47,607.69, whatever the number of accounts.
- Provider spike protection: more than 600 provider calls, or more than $5.00 recorded cost, inside 60 s stops new provider calls for 120 s.
- Daily spend alert threshold: $1,000.00 (assumed cost).
- The global limit is a ceiling for protection, not a plan. A row marked "exceeds global cap" means the global limits would have to be raised (an owner decision with real prices) or users would be refused or queued.
- Token ceilings use a blended price of 3.942 micro-USD per token from the assumed input/output mix.

## What is measured

Nothing in this report. Measured values (overhead of the limits module on a local PostgreSQL container) are in `overhead-measurement.json`; they say nothing about provider prices or real usage.

