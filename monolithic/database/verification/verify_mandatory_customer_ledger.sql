
-- PURPOSE:
-- Verify that every customer bank account must have
-- a corresponding valid customer liability ledger account.


\set ON_ERROR_STOP on

-- Restrict testing to authorised isolated databases.
DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_migration_005_replay_test',
        'fintrans_migration_test',
        'fintrans_migration_replay_test',
        'fintrans_migration_004_replay_test',
        'fintrans_integration_test',
        'fintrans_rollback_test'
    ) THEN
        RAISE EXCEPTION
            'Mandatory ledger verification requires a test database.';
    END IF;
END;
$$;

-- Start a transaction to isolate temporary test records.
BEGIN;

-- Execute tests using restricted application privileges.
SET LOCAL ROLE fintrans_app;


-- ============================================================
-- TEST 1: REJECT ACCOUNT WITHOUT LEDGER
-- ============================================================

DO $$
BEGIN
    BEGIN

        -- Attempt to create an account without a ledger.
        INSERT INTO public.accounts (
            user_id,
            account_number,
            account_type,
            balance,
            currency
        )
        VALUES (
            (SELECT id FROM public.users LIMIT 1),
            '9900000091',
            'current',
            0,
            'GBP'
        );

        -- Force immediate validation of the deferred constraint.
        SET CONSTRAINTS enforce_mandatory_customer_ledger IMMEDIATE;

        -- Fail the test if the invalid account is accepted.
        RAISE EXCEPTION
            'TEST 1 FAILED: Account without ledger accepted.';

    EXCEPTION
        WHEN check_violation THEN

            -- Confirm that the expected constraint rejected it.
            IF SQLERRM NOT LIKE
                'Customer account % requires a valid liability ledger account.'
            THEN
                RAISE;
            END IF;

            RAISE NOTICE
                'TEST 1 PASSED: Account without ledger rejected.';

    END;
END;
$$;


-- ============================================================
-- TEST 2: ACCEPT ACCOUNT WITH VALID LEDGER
-- ============================================================

DO $$
DECLARE

    -- Store the generated customer account identifier.
    v_account_id UUID;

BEGIN

    -- Create a temporary customer bank account.
    INSERT INTO public.accounts (
        user_id,
        account_number,
        account_type,
        balance,
        currency
    )
    VALUES (
        (SELECT id FROM public.users LIMIT 1),
        '9900000092',
        'current',
        0,
        'GBP'
    )
    RETURNING id INTO v_account_id;

    -- Create the corresponding customer liability ledger.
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
    VALUES (
        v_account_id,
        'CUSTOMER_' || v_account_id::TEXT,
        'Current Customer Liability Account - GBP',
        'liability',
        'customer',
        'credit',
        'GBP',
        NULL
    );

    -- Verify that both records satisfy the constraint.
    SET CONSTRAINTS enforce_mandatory_customer_ledger IMMEDIATE;

    RAISE NOTICE
        'TEST 2 PASSED: Account with valid ledger accepted.';

END;
$$;


-- Discard all temporary test records and restore privileges.
ROLLBACK;


-- ============================================================
-- TEST 3: VERIFY NO EXISTING ORPHAN ACCOUNTS
-- ============================================================

DO $$
BEGIN

    -- Search for customer accounts without valid ledgers.
    IF EXISTS (
        SELECT 1
        FROM public.accounts AS a
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.ledger_accounts AS la
            WHERE la.account_id = a.id
              AND la.currency = a.currency
              AND la.account_scope = 'customer'
              AND la.account_category = 'liability'
              AND la.normal_balance = 'credit'
              AND la.system_account_type IS NULL
        )
    ) THEN

        RAISE EXCEPTION
            'TEST 3 FAILED: Orphan customer accounts detected.'
            USING ERRCODE = '23514';

    END IF;

    RAISE NOTICE
        'TEST 3 PASSED: No orphan customer accounts detected.';

END;
$$;


\echo 'MANDATORY CUSTOMER LEDGER VERIFICATION: 3 OF 3 PASSED'
