# FX migration and verification

Use only the named disposable test databases. Replay migrations through 020, then apply 021 and 022 in order. Migration 022 adds the FX chart classifications, reserves, immutable operations, currency journals and postings, quote and allowance links, and controlled routines. The new chart and reserves start with zero balances. Administrative contributions create the first treasury entries.

Provision a separate non-owner PostgreSQL login that inherits the NOLOGIN role `fintrans_fx_admin`. Supply its login and password as `DB_FX_ADMIN_USER` and `DB_FX_ADMIN_PASSWORD` through the local secret mechanism. Use the same host, database and port as the application connection. The ordinary `fintrans_app` role must not inherit FX administrative privileges.

For the automated suite, load `tests/fixtures/enable-simulated-limit-policies.sql`, `tests/fixtures/enable-simulated-fx-policy.sql` and the four rollback fault fixtures into the fresh rollback database. Keep `CURRENCY_EXCHANGE` and all synthetic regulatory configuration inactive outside the test. Synthetic funding is created by the test's authorised API requests. Use the same recorded contribution amounts and currency precisions in future microservices benchmarks.

From `monolithic`, run the focused and combined suites using the approved fixture credentials:

```bash
FINTRANS_TEST_FX=true node --test tests/integration/fx-quotes.test.js tests/integration/fx-settlement.test.js
FINTRANS_TEST_FX=true npm test
```

After the suites, run `database/verification/verify_fx_settlement.sql` as the owner. It independently reconstructs reserves and source-currency allowance totals, validates FX posting patterns per currency and verifies claim and audit links. Run the standard customer and system reconciliation checks in the same test database. Customer reconciliation includes both posting families. Banking clearing reconciliation removes FX movement from the operational balance comparison and checks the legacy clearing book independently. Keep the clean default-deny regulatory baseline separate from the activated fixture database.
