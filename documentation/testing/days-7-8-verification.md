# Days 7–8 backend foundation verification

Replay through migration 022 in a disposable PostgreSQL database, then apply 023–028 in order, then use the financial and security fixtures described below. These migrations install receipts, remittance quotations and settlement, Connect funding, sessions and authentication factors. Migration 026 provisions a NOLOGIN confirmation role. The database owner must have permission to create this role or provision it before applying the migration. Add a dedicated test login inheriting that role and supply `DB_CONNECT_CONFIRM_USER` and `DB_CONNECT_CONFIRM_PASSWORD`. The simulator uses separate keys for the synthetic bank, Apple Pay and Google Pay methods, injected through `CONNECT_SIM_BANK_KEY`, `CONNECT_SIM_APPLE_KEY` and `CONNECT_SIM_GOOGLE_KEY`. No methods are active by default.

For focused coverage, load the approved limit and FX policy fixtures in an isolated integration database, configure the fixture credentials and run:

```sh
FINTRANS_TEST_DAY78=true node --test tests/integration/day7-foundations.test.js
```

The test publishes its own synthetic remittance policy and GBP-to-JPY rate. Keep it separate from the existing FX suite, which targets the same pair. Run the banking/FX suite with `FINTRANS_TEST_FX=true npm test` in the rollback database with the standard fault fixtures. The Days 7–8 focused test is intentionally skipped in that run. The two inactive-currency tests require their separate fixture phase.

Production hardening requires explicit CORS origins if cross-origin clients are allowed, secret injection, a trusted proxy configuration and shared throttling. Session controls deny inactive users and set the current role from PostgreSQL. The explicit fixture mode is limited to named test databases and is disabled under `NODE_ENV=production`. See the security and commercial-readiness registers before enabling additional capabilities.

For remittance simulator tests also inject `REMITTANCE_SIM_BANK_KEY` and, when testing the mobile-money channel, `REMITTANCE_SIM_MOBILE_KEY`. Set `AUTH_FACTOR_KEY` to 32 random bytes encoded as hexadecimal in the private test environment. An existing account with configured factors requires its original key.

The scoped authentication APIs are `POST /api/auth/mfa/enrollment`, `POST /api/auth/mfa/enrollment/confirm` and `POST /api/auth/transaction-pin`. Enrolment requires the current password. Confirmation revokes existing sessions and TOTP counters cannot be reused. A customer or admin with a configured PIN supplies `X-Transaction-Pin` on protected money movement. Factor recovery, key rotation, distributed throttling and mandatory rollout remain separate operational work.

Run `database/verification/verify_remittance_and_connect.sql` on the populated focused test database. Then run customer, Banking clearing and FX reconciliation to confirm that the new posting families preserve those invariants.
