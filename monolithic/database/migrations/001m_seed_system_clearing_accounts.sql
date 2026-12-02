
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001m
-- MODULE: System Clearing Account Provisioning
--
-- PURPOSE:
-- Automatically provision one system clearing account
-- for every registered currency.
--
-- These accounts support simulated financial deposits
-- and withdrawals using double-entry accounting.
-- ============================================================


-- ============================================================
-- SECTION 1: PROVISION SYSTEM CLEARING ACCOUNTS
-- ============================================================

-- Insert system ledger accounts using information
-- retrieved from the central currencies reference table.

INSERT INTO public.ledger_accounts (

    -- System accounts are not owned by customer accounts.
    account_id,

    -- Unique financial ledger account identifier.
    account_code,

    -- Human-readable ledger account name.
    account_name,

    -- Accounting classification.
    account_category,

    -- Identifies the account as a system account.
    account_scope,

    -- Defines the account's normal accounting balance.
    normal_balance,

    -- Currency associated with the ledger account.
    currency,

    -- Identifies the system account's financial purpose.
    system_account_type

)

SELECT

    -- System accounts have no associated customer account.
    NULL::UUID,

    -- Dynamically generate the unique clearing account code.
    --
    -- Example: SYSTEM_CLEARING_GBP

    'SYSTEM_CLEARING_' || TRIM(code),

    -- Generate a descriptive account name.
    --
    -- Example: British Pound System Clearing Account

    name || ' System Clearing Account',

    -- Clearing accounts represent simulated system assets.
    'asset',

    -- Classify the ledger account as a system account.
    'system',

    -- Asset accounts normally carry debit balances.
    'debit',

    -- Use the currency code from the reference table.
    code,

    -- Classify the system account as a clearing account.
    'clearing'

FROM public.currencies

-- Avoid inserting a clearing account that already exists.
-- Existing accounts are validated in the following section.

ON CONFLICT (account_code)

DO NOTHING;


-- ============================================================
-- SECTION 2: VALIDATE CLEARING ACCOUNT PROVISIONING
-- ============================================================

-- Confirm that every registered currency has exactly
-- one correctly classified system clearing account.

DO $$

DECLARE

    -- Store the total number of registered currencies.
    v_currency_count BIGINT;

    -- Store the number of correctly provisioned accounts.
    v_clearing_count BIGINT;

BEGIN

    -- Count all registered currencies.

    SELECT COUNT(*)

    INTO v_currency_count

    FROM public.currencies;


    -- Count correctly configured clearing accounts.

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


    -- Reject the migration if any registered currency
    -- does not have a correctly configured clearing account.

    IF v_currency_count = 0

       OR v_clearing_count <> v_currency_count

    THEN

        RAISE EXCEPTION
            'Clearing account provisioning failed. Expected %, found %.',
            v_currency_count,
            v_clearing_count

        USING ERRCODE = '23514';

    END IF;


    -- Display the successful provisioning result.

    RAISE NOTICE
        'Successfully verified % currency clearing accounts.',
        v_clearing_count;

END;

$$;


-- ============================================================
-- END OF MIGRATION 001m
-- ============================================================
