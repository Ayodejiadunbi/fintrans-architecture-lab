
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: System Account Security Regression Testing
--
-- PURPOSE:
-- Verify that the corrected security function continues
-- to prevent unauthorised system ledger account creation.
-- ============================================================


-- Enforce authorised testing database.

\set ON_ERROR_STOP on

DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION
            'Security verification requires an authorised testing database.';
    END IF;
END;
$$;


-- Begin an isolated database test transaction.

BEGIN;


-- Temporarily assume the ordinary application database role.

SET LOCAL ROLE fintrans_app;


-- Execute the negative authorisation test.

DO $$

BEGIN

    -- Attempt to create a system foreign exchange account
    -- using the ordinary application database role.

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
        NULL,
        'SYSTEM_FX_GBP',
        'GBP Foreign Exchange Account',
        'asset',
        'system',
        'debit',
        'GBP',
        'fx'
    );


    -- Fail the test if the unauthorised insertion succeeds.

    RAISE EXCEPTION
        'TEST FAILED: Application created a system account.';


EXCEPTION

    -- Catch PostgreSQL insufficient privilege errors.

    WHEN insufficient_privilege THEN

        -- Confirm that the corrected security function
        -- generated the expected rejection.

        IF SQLERRM =
            'Application role cannot create system ledger accounts.'
        THEN

            RAISE NOTICE
                'TEST PASSED: Unauthorised system account creation rejected.';

        ELSE

            -- Propagate unexpected errors.

            RAISE;

        END IF;

END;

$$;


-- Roll back temporary changes and restore the original role.

ROLLBACK;


-- Confirm that the 24 legitimate clearing accounts remain
-- and that no unauthorised system accounts were created.

SELECT

    COUNT(*) FILTER (
        WHERE system_account_type = 'clearing'
    ) AS clearing_accounts,

    COUNT(*) FILTER (
        WHERE system_account_type = 'fx'
    ) AS fx_accounts,

    COUNT(*) FILTER (
        WHERE system_account_type = 'settlement'
    ) AS settlement_accounts

FROM public.ledger_accounts

WHERE account_scope = 'system';


-- ============================================================

-- Assert the expected clearing account count.

DO $$
DECLARE
    clearing_count INTEGER;
BEGIN
    SELECT COUNT(*)
    INTO clearing_count
    FROM public.ledger_accounts
    WHERE account_scope = 'system'
    AND system_account_type = 'clearing';

    IF clearing_count <> 24 THEN
        RAISE EXCEPTION
            'TEST FAILED: Expected 24 clearing accounts, found %.',
            clearing_count;
    END IF;

    RAISE NOTICE
        'TEST PASSED: All 24 system clearing accounts remain present.';
END;
$$;


-- END OF SECURITY REGRESSION TEST
-- ============================================================
