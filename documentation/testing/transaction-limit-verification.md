# Milestone 5 verification

## Prepare isolated databases

Replay the base schema and `apply_ledger_migrations.sql` as the test owner against `fintrans_migration_007_replay_test`. Apply migrations 008–019 in order. Create a synthetic customer before migration 012, whose assertions require an existing regulatory profile. Migrations 017–019 require the recorded test owner, and 018–019 also check that PostgreSQL reports server port 5433. Use a TCP connection for those port checks.

Keep a clean default-deny replay database for the policy, allowance and eligibility verifiers. The allowance verifier additionally requires a zero-balance active GBP customer account with its ledger account. Replay 018 with a committed synthetic transaction in a separate disposable database to verify historical attribution.

Clone the empty-usage replay database to `fintrans_rollback_test` before applying 020. Apply [the synthetic policy fixture](../../monolithic/tests/fixtures/enable-simulated-limit-policies.sql) only to a clean test database with inactive services. It installs three simulated services, limits for all active currencies and a synthetic administrator for the concurrency test. The suite grants regulatory eligibility to newly registered synthetic customers through explicitly authorised test-owner connections. Keep privileged fixture credentials local.

For the rollback suite, apply the ledger, audit, notification and account-ledger failure fixtures from `monolithic/tests/fixtures`. They reject marked test operations and leave regular cases available. Use the corresponding disable scripts when removing the fixtures from a shared test instance.

## Run and interpret tests

From `monolithic`, supply the application database connection, JWT secret, test administrator connection and explicit fixture flag. `TEST_ADMIN_DB_PORT` defaults to 5433. When a container maps the server to another host port, set it to that loopback port.

```bash
DB_NAME=fintrans_rollback_test FINTRANS_ALLOW_PRIVILEGED_FIXTURES=true npm test
```

Two tests require the separate inactive-currency phase. Prepare the `Inactive currency transaction restrictions` test with `FINTRANS_INACTIVE_TEST_PHASE=prepare` and an unused private `FINTRANS_INACTIVE_FIXTURE` path while ZMW is active. Deactivate ZMW in the disposable database, rerun that test and `Account creation rejects inactive currencies` with phase `verify`, then restore ZMW and delete the temporary fixture containing the authentication token.

As the test owner, use `database/verification/run_all_verifications.sql` for the populated financial baseline. Its last suite, `verify_regulatory_eligibility.sql`, expects restricted jurisdictions and inactive services. Run it separately against the clean replay baseline when the financial baseline contains active synthetic policies. Run `verify_settled_transaction_limits.sql` after the API suite to compare daily and monthly usage with the immutable consumption records. Run the customer and system reconciliation checks after restoring ZMW.

Read the exact expected SQLSTATE or HTTP status for each rejection. A matching status and unchanged balances, transactions, ledgers or usage establish the intended rollback. Test execution times are functional test evidence.

## Follow-up review and FX regression

The review replay started from a fresh PostgreSQL 17.12 instance, applied the base schema, migrations 001–019 and then 020. One committed GBP 42.50 transaction before 018 exercised historical attribution. The earlier tracked migrations were unchanged in Git. Run the FX regression with `FINTRANS_TEST_FX=true` and the same authorised test owner configuration after migration 021 is applied.

```bash
FINTRANS_TEST_FX=true node --test tests/integration/fx-quotes.test.js
FINTRANS_TEST_FX=true npm test
```

The focused test checks stale administrator JWT claims, numeric input restrictions, rate versioning, concurrent idempotent quotes, conflicting retries, cross-customer access, expired rates and claims, disabled pairs, restricted SQL privileges, and rollback of a claimed quote. It exercises exact half-even ties at 0, 2 and 3 decimal places and a large NUMERIC edge case.
