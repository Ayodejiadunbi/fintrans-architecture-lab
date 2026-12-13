# Day 11 Administration Portal foundation

## Checkpoint and migration sequence

The local branch `feature/day11-administration-portal` starts at Day 10 `c314255`. Apply `054_administration_foundation.sql` then `055_administration_operational_views.sql` after 053 as the migration owner. The owner must be allowed to create the dedicated NOLOGIN group during installation. The runtime account is separate and should have only that group and normal database CONNECT access. Clean bootstrap through 055 passed on PostgreSQL 17. Existing migrations and the customer frontend were preserved.

The environment provider reported a current running state and no failure record. It provided no explanation for the previously observed attention badge.

## Verified controls

The isolated staff integration suite covers customer token and staff token separation, real customer login, forged customer claims, missing and replayed TOTP, login throttling, expiry, independent revocation, suspension, wrong-role denial, scoped search and record access, sensitive-field exclusion, least-privilege database grants, blocked self-approval even when the fixture has both permissions, concurrent approval replay and audit generation.

Chromium verified staff sign-in, overview, operations search, role-filtered navigation, independent suspension and sign-out. The four captured views passed axe checks and overflow assertions at 320, 375, 390, 768, 1024 and 1440 px. Screenshots at 390 and 1440 px show only synthetic fixtures. The browser smoke used actual staff TOTP and administrative HTTP routes. It worked with a synthetic database and did not verify a production identity provider.

## Day 10 parallel review references

The prior Day 10 broad command produced three configuration or fixture failures. These targeted reruns passed and the records remain available locally:

- `monolithic/tests/integration/day7-foundations.test.js` — **owned receipts, remittance quotation and session controls**. See `/workspace/.fintrans-evidence/frontend-restructuring/day7-configured.log`. Proper isolated FX, remittance and Connect signing settings were needed.
- `monolithic/tests/integration/fx-quotes.test.js` — **FX API versions rates, protects quote ownership and claims quotes once**. See `/workspace/.fintrans-evidence/frontend-restructuring/financial-retry.log`. The configured FX administration connection was needed. The same retry log includes earlier failures from the other two suites.
- `monolithic/tests/integration/fx-settlement.test.js` — **FX conversion, treasury, reversal and rollback reconcile**. See `/workspace/.fintrans-evidence/frontend-restructuring/fx-small-reserve.log`. Use the authorised rollback fixture with a small USD reserve and the separate FX administration connection.

No financial mutation was added to the new portal. New financial acceptance requires connecting staff identities to the existing role-separated Pay workflow while preserving reviewer and approver separation, step-up and PIN rules, and the established execution and ledger functions. Operator credential recovery and role-change workflows, commercial rights, gateway parity and broader monitoring remain outside the verified foundation.

## Results

- `node --test monolithic/tests/integration/day11-admin.test.js` with isolated opt-in passed its combined integration scenario without skips.
- `npm --prefix admin-frontend test` passed two tests. `npm --prefix frontend test` passed 15 tests with two gateway-dependent skips. Eight registration policy tests passed.
- The configured Day 7 Foundations and platform backend acceptance suites each passed, covering the existing customer authentication, remittance, merchant/payment, cards and authoritative ledger invariants.
- Customer account reconciliation matched 2,289 accounts and all six clearing assertions passed across 24 currencies.
- Both Vite production builds and all three npm audits passed. Audits reported zero known vulnerabilities.
- No production database or PostgreSQL host configuration was changed. Nothing was published. Logs are in `/workspace/.fintrans-evidence/day11/`.
