
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Financial Database Migration Manifest
--
-- PURPOSE:
-- Execute financial ledger migrations in their required
-- dependency order.
--
-- PREREQUISITES:
-- The original FinTrans database schema must exist.
-- The fintrans_app database role must exist.
--
-- WARNING:
-- This migration is intended for an unmigrated database.
-- Do not execute it against an already migrated database.
-- ============================================================


-- Stop execution immediately if a migration fails.

\set ON_ERROR_STOP on

\pset pager off


-- ============================================================
-- SECTION 1: MIGRATION SAFETY CHECKS
-- ============================================================

-- Restrict this migration runner to a dedicated test database
-- until the Node.js financial integration is ready.

DO $$
BEGIN

    IF current_database() NOT IN (
        'fintrans_migration_007_replay_test'
    ) THEN

        RAISE EXCEPTION
            'Migration requires an authorised migration testing database.';

    END IF;

    -- Prevent accidental migration of an existing ledger.

    IF to_regclass('public.ledger_accounts') IS NOT NULL
    OR to_regclass('public.ledger_journals') IS NOT NULL
    OR to_regclass('public.ledger_postings') IS NOT NULL
    THEN

        RAISE EXCEPTION
            'Financial ledger tables already exist.';

    END IF;

    -- Verify that the original financial tables exist.

    IF to_regclass('public.users') IS NULL
    OR to_regclass('public.accounts') IS NULL
    OR to_regclass('public.transactions') IS NULL
    OR to_regclass('public.notifications') IS NULL
    OR to_regclass('public.audit_logs') IS NULL
    THEN

        RAISE EXCEPTION
            'Original FinTrans database schema is incomplete.';

    END IF;

    -- Confirm that the application role exists.

    IF NOT EXISTS (

        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'fintrans_app'

    )
    THEN

        RAISE EXCEPTION
            'Required application role fintrans_app does not exist.';

    END IF;

END;
$$;


\echo 'FINTRANS FINANCIAL MIGRATION STARTED'


-- ============================================================
-- SECTION 2: FINANCIAL LEDGER FOUNDATION
-- ============================================================

-- Create double-entry accounting tables.

\ir 001_create_financial_ledger.sql

-- Protect accounting records from modification.

\ir 001b_enforce_ledger_integrity.sql

-- Enforce balanced debit and credit postings.

\ir 001c_enforce_journal_balance.sql

-- Verify transaction and journal consistency.

\ir 001d_enforce_transaction_consistency.sql

-- Require completed transactions to have journals.

\ir 001e_enforce_mandatory_journal.sql


-- ============================================================
-- SECTION 3: DATABASE SECURITY
-- ============================================================

-- Restrict application database privileges.

\ir 001f_harden_ledger_security.sql


-- ============================================================
-- SECTION 4: MULTI-CURRENCY INFRASTRUCTURE
-- ============================================================

-- Create supported currency definitions.

\ir 001g_create_currency_reference.sql

-- Enforce currency relationships across financial tables.

\ir 001h_enforce_multi_currency_constraints.sql

-- Enforce currency-specific monetary precision.

\ir 001i_enforce_currency_precision.sql

-- Make accounting journals currency-aware.

\ir 001j_enforce_currency_aware_journals.sql

-- Classify system-owned ledger accounts.

\ir 001k_classify_system_ledger_accounts.sql

-- Prevent new operations using inactive currencies.

\ir 001l_enforce_active_currencies.sql


-- ============================================================
-- SECTION 5: SYSTEM ACCOUNT SECURITY CORRECTION
-- ============================================================

-- IMPORTANT:
-- This corrective migration must execute BEFORE 001m.
-- It corrects the system account creation security function.

\ir 001ma_fix_system_account_security.sql


-- ============================================================
-- SECTION 6: FINANCIAL ACCOUNT PROVISIONING
-- ============================================================

-- Create system clearing accounts for supported currencies.

\ir 001m_seed_system_clearing_accounts.sql

-- Create customer liability ledger accounts.

\ir 001n_seed_customer_ledger_accounts.sql


-- ============================================================
-- SECTION 7: HISTORICAL TRANSACTION MIGRATION
-- ============================================================

-- Convert existing completed transactions into
-- balanced double-entry accounting records.

-- Start an atomic historical transaction migration.
BEGIN;

\ir 002_migrate_historical_transactions.sql

-- Commit only after all migration statements succeed.
COMMIT;



-- ============================================================
-- SECTION 8: CURRENCY VALIDATION SECURITY CORRECTION
-- ============================================================

-- Correct currency validation execution permissions.

\ir 003_fix_currency_validation_permissions.sql



-- ============================================================
-- SECTION 9: MANDATORY CUSTOMER LEDGER ACCOUNT
-- ============================================================

-- Require every customer account to have a valid ledger.

-- Start an atomic customer ledger migration.
BEGIN;

\ir 004_enforce_mandatory_customer_ledger_account.sql

-- Commit only after successful constraint creation.
COMMIT;


-- ============================================================
-- SECTION 10: TRANSACTION REVERSAL SUPPORT
-- ============================================================

-- Enable financial compensation while preserving original records.

\ir 005_support_transaction_reversals.sql



-- ============================================================
-- SECTION 11: NOTIFICATION INTEGRITY
-- ============================================================

-- Prevent duplicate and inconsistent customer notifications.

\ir 006_enforce_notification_integrity.sql



-- ============================================================
-- SECTION 12: SUPPORTED CURRENCY EXPANSION
-- ============================================================

-- Expand supported currencies from 8 to 24.
-- Create a dedicated system clearing account for each new currency.
-- Migration 007 manages its own atomic transaction.

\ir 007_expand_supported_currencies.sql


\echo 'FINTRANS MIGRATION STATEMENTS COMPLETED'


-- ============================================================
-- END OF FINANCIAL DATABASE MIGRATION MANIFEST
-- ============================================================
