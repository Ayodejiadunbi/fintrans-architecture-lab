
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001n
-- MODULE: Customer Ledger Account Provisioning
--
-- PURPOSE:
-- Create a corresponding liability ledger account
-- for every existing customer financial account.
--
-- DESIGN PRINCIPLES:
-- 1. One-to-one account relationship.
-- 2. Multi-currency compatibility.
-- 3. Idempotent account provisioning.
-- 4. Financial data integrity.
-- 5. Stable internal accounting identifiers.
-- ============================================================


-- Insert customer ledger accounts using information
-- from the existing financial accounts table.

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

    -- Link the ledger account to the financial account.
    a.id,

    -- Generate a stable and unique accounting identifier.
    'CUSTOMER_' || a.id::TEXT,

    -- Generate a descriptive ledger account name.
    INITCAP(a.account_type) ||
        ' Customer Liability Account - ' ||
        TRIM(a.currency),

    -- Customer deposits represent institutional liabilities.
    'liability',

    -- Classify this account as a customer ledger account.
    'customer',

    -- Liability accounts normally carry credit balances.
    'credit',

    -- Preserve the original financial account currency.
    a.currency,

    -- Customer accounts do not have a system account type.
    NULL

FROM public.accounts AS a


-- Prevent duplicate ledger accounts if the migration
-- is executed more than once.

ON CONFLICT (account_id)

DO NOTHING;


-- ============================================================
-- POST-MIGRATION VALIDATION
-- ============================================================


DO $$

DECLARE

    -- Store the total number of financial accounts.
    v_financial_account_count BIGINT;

    -- Store the total number of customer ledger accounts.
    v_customer_ledger_count BIGINT;

    -- Store the number of missing or incorrectly
    -- configured customer ledger accounts.
    v_invalid_account_count BIGINT;


BEGIN

    -- Count all existing financial accounts.

    SELECT COUNT(*)

    INTO v_financial_account_count

    FROM public.accounts;


    -- Count all customer ledger accounts.

    SELECT COUNT(*)

    INTO v_customer_ledger_count

    FROM public.ledger_accounts

    WHERE account_scope = 'customer';


    -- Verify that every financial account has a correctly
    -- configured corresponding customer ledger account.

    SELECT COUNT(*)

    INTO v_invalid_account_count

    FROM public.accounts AS a

    LEFT JOIN public.ledger_accounts AS la

        ON la.account_id = a.id

    WHERE

        la.id IS NULL

        OR la.account_scope
            IS DISTINCT FROM 'customer'

        OR la.account_category
            IS DISTINCT FROM 'liability'

        OR la.normal_balance
            IS DISTINCT FROM 'credit'

        OR la.currency
            IS DISTINCT FROM a.currency

        OR la.account_code
            IS DISTINCT FROM ('CUSTOMER_' || a.id::TEXT)

        OR la.system_account_type IS NOT NULL;


    -- Reject the migration if the number of financial
    -- accounts and customer ledger accounts differs.

    IF v_financial_account_count
        <> v_customer_ledger_count THEN

        RAISE EXCEPTION

            'Customer ledger provisioning failed. Expected %, found %.',

            v_financial_account_count,
            v_customer_ledger_count

        USING ERRCODE = '23514';

    END IF;


    -- Reject the migration if any customer ledger account
    -- is missing or incorrectly configured.

    IF v_invalid_account_count > 0 THEN

        RAISE EXCEPTION

            'Customer ledger validation failed. Invalid accounts: %.',

            v_invalid_account_count

        USING ERRCODE = '23514';

    END IF;


    -- Report successful provisioning.

    RAISE NOTICE

        'Successfully verified % customer ledger accounts.',

        v_customer_ledger_count;


END;

$$;


-- ============================================================
-- END OF MIGRATION 001n
-- ============================================================
