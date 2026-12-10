
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Central Database Verification Runner
--
-- PURPOSE:
-- Execute all 174 automated financial tests and assertions,
-- followed by customer and system reconciliation reports.
--
-- SAFETY:
-- Restrict execution to authorised isolated test databases.
-- ============================================================


-- Stop execution immediately if any verification fails.

\set ON_ERROR_STOP on


-- Disable interactive output pagination.

\pset pager off


-- ============================================================
-- SECTION 1: DATABASE SAFETY VERIFICATION
-- ============================================================

-- Confirm that the connected database is an authorised
-- isolated financial testing environment.

SELECT current_database() IN (


    'fintrans_migration_007_replay_test',
    'fintrans_integration_test',
    'fintrans_rollback_test'

) AS correct_database

\gset


-- Prevent accidental execution against the main database.

\if :correct_database

    \echo 'Authorised isolated testing database verified.'

\else

    DO $$
    BEGIN

        RAISE EXCEPTION
            'Verification requires an authorised test database.';

    END;
    $$;

\endif


\echo '================================================'
\echo 'FINTRANS DATABASE VERIFICATION STARTED'
\echo '================================================'


-- ============================================================
-- SUITE 1: LEDGER IMMUTABILITY
-- ============================================================

-- Verify protection against modification and deletion
-- of existing financial records.

\echo 'SUITE 1: Ledger immutability - 6 tests'

\ir verify_ledger_immutability.sql


-- ============================================================
-- SUITE 2: JOURNAL INTEGRITY
-- ============================================================

-- Verify mandatory journals and balanced financial postings.

\echo 'SUITE 2: Journal integrity - 7 tests'

\ir verify_journal_integrity.sql


-- ============================================================
-- SUITE 3: MULTI-CURRENCY INTEGRITY
-- ============================================================

-- Verify currency relationships and monetary precision.

\echo 'SUITE 3: Currency integrity - 12 tests'

\ir verify_currency_integrity.sql


-- ============================================================
-- SUITE 4: APPLICATION DATABASE SECURITY
-- ============================================================

-- Verify application-role permissions and financial
-- record protection.

\echo 'SUITE 4: Application security - 15 tests'

\ir verify_application_security.sql


-- ============================================================
-- SUITE 5: LEDGER POSTING CURRENCY INTEGRITY
-- ============================================================

-- Verify monetary values, posting currencies and
-- currency-specific decimal precision.

\echo 'SUITE 5: Posting currency integrity - 10 tests'

\ir verify_posting_currency.sql


-- ============================================================
-- SUITE 6: LEDGER BALANCE ASSERTIONS
-- ============================================================

-- Verify existing journal completeness, accounting balance
-- and transaction consistency.

\echo 'SUITE 6: Ledger balance verification - 6 assertions'

\ir verify_ledger_balance.sql


-- ============================================================
-- SUITE 7: SYSTEM RECONCILIATION ASSERTIONS
-- ============================================================

-- Verify system clearing balances against transactions,
-- operational customer balances and ledger liabilities.

\echo 'SUITE 7: System reconciliation - 6 assertions'

\ir verify_system_reconciliation.sql


-- ============================================================
-- SUITE 8: CUSTOMER ACCOUNT RECONCILIATION
-- ============================================================

-- Verify and display individual customer account balances.

\echo 'SUITE 8: Customer account reconciliation'

\ir reconcile_customer_accounts.sql


-- ============================================================
-- SUITE 9: SYSTEM ACCOUNT RECONCILIATION REPORT
-- ============================================================

-- Display financial reconciliation for every currency.

\echo 'SUITE 9: System account reconciliation report'

\ir reconcile_system_accounts.sql



-- ============================================================
-- SUITE 10: MANDATORY CUSTOMER LEDGER VERIFICATION
-- ============================================================

-- Verify mandatory ledger creation and detect orphan accounts.

\echo 'SUITE 10: Mandatory customer ledger - 3 tests'

\ir verify_mandatory_customer_ledger.sql


-- ============================================================
-- SUITE 11: TRANSACTION REVERSAL INTEGRITY
-- ============================================================

-- Verify reversal relationships, monetary compensation,
-- transaction uniqueness and administrator audit records.

\echo 'SUITE 11: Transaction reversal integrity - 7 assertions'

\ir verify_transaction_reversals.sql


-- ============================================================
-- SUITE 12: NOTIFICATION INTEGRITY
-- ============================================================

-- Verify notification constraints, indexes, transaction
-- relationships, customer ownership and recipient coverage.

\echo 'SUITE 12: Notification integrity - 10 assertions'

\ir verify_notification_integrity.sql


-- ============================================================
-- SUITE 13: EXPANDED CURRENCY VERIFICATION
-- ============================================================

-- Verify valid monetary precision, invalid precision rejection
-- and complete deposit reconciliation across all 24 currencies.

\echo 'SUITE 13: Expanded currency verification - 72 tests'

\ir verify_expanded_currencies.sql


-- ============================================================
-- SUITE 14: COUNTRY REFERENCE INTEGRITY
-- ============================================================

-- Verify country identifiers, reference relationships,
-- dataset consistency and application-role permissions.

\echo 'SUITE 14: Country reference integrity - 8 assertions'

\ir verify_country_reference.sql


-- ============================================================
-- SUITE 15: REGULATORY ELIGIBILITY VERIFICATION
-- ============================================================

-- Verify regulatory coverage, financial capabilities,
-- default-deny evaluation and application-role permissions.

\echo 'SUITE 15: Regulatory eligibility - 12 assertions'

\ir verify_regulatory_eligibility.sql


-- ============================================================
-- FINAL VERIFICATION STATUS
-- ============================================================

-- This section is reached only when the preceding scripts
-- complete without raising an unhandled error.

\echo '================================================'
\echo 'FINTRANS DATABASE VERIFICATION COMPLETED'
\echo 'ALL 174 AUTOMATED TESTS AND ASSERTIONS PASSED'
\echo 'CUSTOMER RECONCILIATION COMPLETED'
\echo 'SYSTEM RECONCILIATION COMPLETED'
\echo '================================================'


-- ============================================================
-- END OF CENTRAL DATABASE VERIFICATION RUNNER
-- ============================================================
