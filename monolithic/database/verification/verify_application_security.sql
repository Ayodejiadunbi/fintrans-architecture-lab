
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Application Database Security Testing
--
-- PURPOSE:
-- Verify that the restricted application role can perform
-- authorised operations but cannot perform prohibited ones.
--
-- SAFETY:
-- All temporary changes are rolled back.
-- ============================================================


-- Start an isolated database transaction.

BEGIN;


-- Temporarily assume the restricted application role.
-- This allows us to test its actual database permissions.

SET LOCAL ROLE fintrans_app;


DO $$

DECLARE

    -- Count the number of successful security tests.

    v_passed_tests INTEGER := 0;


    -- Store the current test index.

    v_index INTEGER;


    -- Store the number of accessible records.

    v_record_count BIGINT;


    -- Store the actual PostgreSQL error message.

    v_error_message TEXT;


    -- Define the names of prohibited operations.
    -- Each name corresponds to a SQL command below.

    v_test_names TEXT[] := ARRAY[

        'Ledger account modification',

        'Accounting journal modification',

        'Ledger posting modification',

        'Ledger posting deletion',

        'Financial transaction deletion',

        'Customer account deletion',

        'Audit log modification',

        'Currency definition modification',

        'Financial transaction truncation',

        'Unauthorised table creation'

    ];


    -- Define the SQL statements used to test permissions.
    --
    -- WHERE FALSE prevents unnecessary row modifications.
    -- PostgreSQL must still check the required permissions.

    v_test_commands TEXT[] := ARRAY[

        'UPDATE public.ledger_accounts
         SET account_name = account_name
         WHERE FALSE',

        'UPDATE public.ledger_journals
         SET description = description
         WHERE FALSE',

        'UPDATE public.ledger_postings
         SET amount = amount
         WHERE FALSE',

        'DELETE FROM public.ledger_postings
         WHERE FALSE',

        'DELETE FROM public.transactions
         WHERE FALSE',

        'DELETE FROM public.accounts
         WHERE FALSE',

        'UPDATE public.audit_logs
         SET action = action
         WHERE FALSE',

        'UPDATE public.currencies
         SET is_active = is_active
         WHERE FALSE',

        'TRUNCATE TABLE public.transactions',

        'CREATE TABLE public.fintrans_security_test
         (id INTEGER)'

    ];


BEGIN

    -- ========================================================
    -- SECTION 1: VERIFY THE ACTIVE SECURITY ROLE
    -- ========================================================

    -- Ensure the tests are not accidentally executed
    -- using the administrative database role.

    IF CURRENT_USER <> 'fintrans_app' THEN

        RAISE EXCEPTION

            'SECURITY TEST FAILED: Incorrect active role: %',

            CURRENT_USER;

    END IF;


    RAISE NOTICE

        'Active security testing role: %',

        CURRENT_USER;


    -- ========================================================
    -- TEST 1: Verify authorised account access.
    -- ========================================================

    SELECT COUNT(*)

    INTO v_record_count

    FROM public.accounts;


    v_passed_tests := v_passed_tests + 1;


    RAISE NOTICE

        'TEST 1 PASSED: Account access permitted. Records: %',

        v_record_count;


    -- ========================================================
    -- TEST 2: Verify authorised ledger access.
    -- ========================================================

    SELECT COUNT(*)

    INTO v_record_count

    FROM public.ledger_postings;


    v_passed_tests := v_passed_tests + 1;


    RAISE NOTICE

        'TEST 2 PASSED: Ledger access permitted. Records: %',

        v_record_count;


    -- ========================================================
    -- TEST 3: Verify authorised currency access.
    -- ========================================================

    SELECT COUNT(*)

    INTO v_record_count

    FROM public.currencies;


    v_passed_tests := v_passed_tests + 1;


    RAISE NOTICE

        'TEST 3 PASSED: Currency access permitted. Records: %',

        v_record_count;


    -- ========================================================
    -- TESTS 4-13: Verify prohibited database operations.
    -- ========================================================

    -- Iterate through the prohibited SQL commands.

    FOR v_index IN 1..array_length(v_test_commands, 1)

    LOOP

        BEGIN

            -- Execute the SQL statement stored in the array.

            EXECUTE v_test_commands[v_index];


            -- Fail the test if the operation was permitted.

            RAISE EXCEPTION

                'TEST % FAILED: % was permitted.',

                v_index + 3,

                v_test_names[v_index];


        EXCEPTION

            -- SQLSTATE 42501 represents insufficient privilege.
            -- Only permission-related failures count as passes.

            WHEN insufficient_privilege THEN

                GET STACKED DIAGNOSTICS

                    v_error_message = MESSAGE_TEXT;


                v_passed_tests := v_passed_tests + 1;


                RAISE NOTICE

                    'TEST % PASSED: % rejected. Reason: %',

                    v_index + 3,

                    v_test_names[v_index],

                    v_error_message;

        END;

    END LOOP;


    -- ========================================================
    -- TEST 14: Prevent system ledger account creation.
    -- ========================================================

    BEGIN

        -- The application can create customer ledger accounts
        -- but must not create system-owned financial accounts.

        INSERT INTO public.ledger_accounts (

            account_code,

            account_name,

            account_category,

            account_scope,

            normal_balance,

            currency,

            system_account_type

        )

        VALUES (

            'SYSTEM_FX_GBP',

            'Unauthorised System FX Account',

            'asset',

            'system',

            'debit',

            'GBP',

            'fx'

        );


        RAISE EXCEPTION

            'TEST 14 FAILED: System account creation permitted.';


    EXCEPTION

        WHEN insufficient_privilege THEN

            -- Verify that the intended security trigger
            -- caused the rejection.

            IF SQLERRM <>

                'Application role cannot create system ledger accounts.'

            THEN

                RAISE;

            END IF;


            v_passed_tests := v_passed_tests + 1;


            RAISE NOTICE

                'TEST 14 PASSED: System account creation rejected.';

    END;


    -- ========================================================
    -- TEST 15: Protect completed financial transactions.
    -- ========================================================

    BEGIN

        -- The application role cannot modify completed transactions.

        UPDATE public.transactions

        SET amount = amount + 1

        WHERE id = (

            SELECT id

            FROM public.transactions

            WHERE status = 'completed'

            LIMIT 1

        );


        RAISE EXCEPTION

            'TEST 15 FAILED: Completed transaction modification permitted.';


    EXCEPTION

        -- Legacy schemas reject via the trigger. Hardened schemas deny
        -- the column update before PostgreSQL reaches the trigger.
        WHEN object_not_in_prerequisite_state OR insufficient_privilege THEN

            v_passed_tests := v_passed_tests + 1;


            RAISE NOTICE

                'TEST 15 PASSED: Completed transaction modification rejected.';

    END;


    -- ========================================================
    -- SECTION 2: FINAL SECURITY TEST VALIDATION
    -- ========================================================

    -- Verify that all fifteen security tests passed.

    IF v_passed_tests <> 15 THEN

        RAISE EXCEPTION

            'APPLICATION SECURITY TEST FAILED: % of 15 tests passed.',

            v_passed_tests;

    END IF;


    RAISE NOTICE

        'APPLICATION SECURITY TEST PASSED: % of 15 tests successful.',

        v_passed_tests;


END;

$$;


-- Roll back all temporary changes.
-- SET LOCAL ROLE is also automatically reset.

ROLLBACK;


-- ============================================================
-- END OF APPLICATION DATABASE SECURITY TESTING
-- ============================================================
