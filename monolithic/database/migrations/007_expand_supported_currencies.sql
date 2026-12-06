-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 007
-- MODULE: African Currency Expansion
--
-- PURPOSE:
-- Expand supported currencies from 8 to 24 and provision
-- corresponding system clearing accounts atomically.
-- ============================================================

-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Begin an atomic database transaction.
BEGIN;


-- ============================================================
-- SECTION 1: MIGRATION SAFETY CHECKS
-- ============================================================

DO $$

DECLARE

    -- Store the authorised ledger table owner's role.
    v_table_owner NAME;

BEGIN

    -- Restrict migration execution to isolated databases.
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN

        RAISE EXCEPTION
            'Currency expansion is restricted to authorised test databases.';

    END IF;

    -- Retrieve the ledger table owner.
    SELECT pg_get_userbyid(relowner)
    INTO STRICT v_table_owner
    FROM pg_class
    WHERE oid = 'public.ledger_accounts'::regclass;

    -- Prevent unauthorised system account provisioning.
    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> v_table_owner THEN

        RAISE EXCEPTION
            'Only the authorised ledger owner may execute this migration.'
        USING ERRCODE = '42501';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 2: CONCURRENCY PROTECTION
-- ============================================================

-- Prevent concurrent writes to currency definitions
-- and ledger accounts during migration execution.
LOCK TABLE
    public.currencies,
    public.ledger_accounts
IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 3: VALIDATE EXISTING CURRENCY BASELINE
-- ============================================================

DO $$

BEGIN

    -- Require exactly the original eight currency definitions.
    IF (SELECT COUNT(*) FROM public.currencies) <> 8

       OR EXISTS (
           SELECT 1
           FROM public.currencies
           WHERE code NOT IN (
               'GBP', 'USD', 'EUR', 'NGN',
               'CAD', 'AUD', 'CHF', 'JPY'
           )
       )

    THEN

        RAISE EXCEPTION
            'Unexpected currency baseline. Migration stopped.';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 4: REGISTER ADDITIONAL AFRICAN CURRENCIES
-- ============================================================

-- Insert currency codes, names, display symbols and
-- permitted monetary decimal precision.
--
-- Currency activation enables technical support.
-- Customer eligibility will be controlled separately.

INSERT INTO public.currencies (
    code,
    name,
    symbol,
    decimal_places,
    is_active
)

VALUES

    ('GHS', 'Ghanaian Cedi', 'GH₵', 2, TRUE),

    ('ZAR', 'South African Rand', 'R', 2, TRUE),

    ('KES', 'Kenyan Shilling', 'KSh', 2, TRUE),

    ('UGX', 'Ugandan Shilling', 'USh', 0, TRUE),

    ('TZS', 'Tanzanian Shilling', 'TSh', 2, TRUE),

    ('RWF', 'Rwandan Franc', 'FRw', 0, TRUE),

    ('EGP', 'Egyptian Pound', 'E£', 2, TRUE),

    ('MAD', 'Moroccan Dirham', 'DH', 2, TRUE),

    ('ETB', 'Ethiopian Birr', 'Br', 2, TRUE),

    ('ZMW', 'Zambian Kwacha', 'ZK', 2, TRUE),

    ('BWP', 'Botswana Pula', 'P', 2, TRUE),

    ('AOA', 'Angolan Kwanza', 'Kz', 2, TRUE),

    ('GMD', 'Gambian Dalasi', 'D', 2, TRUE),

    ('SLE', 'Sierra Leonean Leone', 'Le', 2, TRUE),

    ('XOF', 'West African CFA Franc', 'CFA', 0, TRUE),

    ('XAF', 'Central African CFA Franc', 'FCFA', 0, TRUE);


-- ============================================================
-- SECTION 5: PROVISION SYSTEM CLEARING ACCOUNTS
-- ============================================================

-- Create one system clearing account for each new currency.
-- Existing customer accounts and ledger records are preserved.

INSERT INTO public.ledger_accounts (
    account_id,
    account_code,
    account_name,
    account_category,
    account_scope,
    normal_balance,
    currency,
    system_account_type
)

SELECT

    -- System accounts do not belong to individual customers.
    NULL::UUID,

    -- Generate the standard clearing account identifier.
    'SYSTEM_CLEARING_' || TRIM(code),

    -- Generate a human-readable account name.
    name || ' System Clearing Account',

    -- Clearing accounts represent simulated system assets.
    'asset',

    -- Identify the account as a system ledger account.
    'system',

    -- Asset accounts normally carry debit balances.
    'debit',

    -- Associate the ledger account with its currency.
    code,

    -- Identify the account's financial responsibility.
    'clearing'

FROM public.currencies

-- Restrict provisioning to the sixteen new currencies.
WHERE code IN (
    'GHS', 'ZAR', 'KES', 'UGX',
    'TZS', 'RWF', 'EGP', 'MAD',
    'ETB', 'ZMW', 'BWP', 'AOA',
    'GMD', 'SLE', 'XOF', 'XAF'
);


-- ============================================================
-- SECTION 6: VERIFY MIGRATION INTEGRITY
-- ============================================================

DO $$

DECLARE

    -- Store the number of registered currencies.
    v_currency_count BIGINT;

    -- Store the number of correctly classified clearing accounts.
    v_clearing_count BIGINT;

BEGIN

    -- Count all registered currencies.
    SELECT COUNT(*)
    INTO v_currency_count
    FROM public.currencies;

    -- Require exactly twenty-four currency definitions.
    IF v_currency_count <> 24 THEN

        RAISE EXCEPTION
            'Expected 24 currencies, found %.',
            v_currency_count;

    END IF;

    -- Verify zero-decimal currency precision.
    IF EXISTS (
        SELECT 1
        FROM public.currencies
        WHERE code IN ('JPY', 'UGX', 'RWF', 'XOF', 'XAF')
        AND decimal_places <> 0
    ) THEN

        RAISE EXCEPTION
            'Incorrect zero-decimal currency configuration.';

    END IF;

    -- Verify two-decimal currency precision.
    IF EXISTS (
        SELECT 1
        FROM public.currencies
        WHERE code NOT IN ('JPY', 'UGX', 'RWF', 'XOF', 'XAF')
        AND decimal_places <> 2
    ) THEN

        RAISE EXCEPTION
            'Incorrect two-decimal currency configuration.';

    END IF;

    -- Count correctly configured system clearing accounts.
    SELECT COUNT(*)
    INTO v_clearing_count
    FROM public.ledger_accounts AS la

    INNER JOIN public.currencies AS c
        ON la.currency = c.code

    WHERE la.account_scope = 'system'
    AND la.account_category = 'asset'
    AND la.system_account_type = 'clearing'
    AND la.normal_balance = 'debit'
    AND la.account_id IS NULL
    AND la.account_code =
        'SYSTEM_CLEARING_' || TRIM(c.code);

    -- Reject incomplete clearing account provisioning.
    IF v_clearing_count <> v_currency_count THEN

        RAISE EXCEPTION
            'Expected % clearing accounts, found %.',
            v_currency_count,
            v_clearing_count;

    END IF;

    -- Display successful validation results.
    RAISE NOTICE
        'Currency definitions verified: %.',
        v_currency_count;

    RAISE NOTICE
        'System clearing accounts verified: %.',
        v_clearing_count;

END;

$$;


-- ============================================================
-- SECTION 7: COMMIT MIGRATION
-- ============================================================

-- Permanently save changes only after validation succeeds.
COMMIT;

\echo 'MIGRATION 007 COMPLETED SUCCESSFULLY'
