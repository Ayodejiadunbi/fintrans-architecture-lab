
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Multi-Currency Integrity Testing
--
-- PURPOSE:
-- Verify currency precision, currency immutability,
-- supported currencies and account currency consistency.
--
-- SAFETY:
-- All temporary records and currency changes are rolled back.
-- ============================================================

BEGIN;

DO $$

DECLARE

    -- Store an existing customer identifier.

    v_user_id UUID;

    -- Store an existing GBP account identifier.

    v_gbp_account_id UUID;

    -- Store the temporary Japanese yen account identifier.

    v_jpy_account_id UUID;

    -- Count successful tests.

    v_passed_tests INTEGER := 0;

    -- Capture the actual PostgreSQL error message.

    v_error_message TEXT;

BEGIN

    -- ========================================================
    -- SECTION 1: PREPARE EXISTING CUSTOMER DATA
    -- ========================================================

    SELECT
        id,
        user_id

    INTO STRICT
        v_gbp_account_id,
        v_user_id

    FROM public.accounts

    WHERE currency = 'GBP'

    AND is_active = TRUE

    ORDER BY id

    LIMIT 1;


    -- ========================================================
    -- TEST 1: Reject excessive GBP account precision.
    -- ========================================================

    BEGIN

        INSERT INTO public.accounts (

            user_id,
            account_number,
            account_type,
            balance,
            currency

        )

        VALUES (

            v_user_id,
            '9900000001',
            'current',
            100.257,
            'GBP'

        );

        RAISE EXCEPTION
            'TEST 1 FAILED: Invalid GBP precision accepted.';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                '%exceeds the permitted%decimal places%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 1 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 2: Reject fractional JPY account balances.
    -- ========================================================

    BEGIN

        INSERT INTO public.accounts (

            user_id,
            account_number,
            account_type,
            balance,
            currency

        )

        VALUES (

            v_user_id,
            '9900000002',
            'current',
            1500.50,
            'JPY'

        );

        RAISE EXCEPTION
            'TEST 2 FAILED: Fractional JPY balance accepted.';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                '%exceeds the permitted%decimal places%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 2 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 3: Reject unsupported currencies.
    -- ========================================================

    BEGIN

        INSERT INTO public.accounts (

            user_id,
            account_number,
            account_type,
            balance,
            currency

        )

        VALUES (

            v_user_id,
            '9900000003',
            'current',
            0,
            'XYZ'

        );

        RAISE EXCEPTION
            'TEST 3 FAILED: Unsupported currency accepted.';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                'Unsupported currency:%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 3 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 4: Reject inactive currencies.
    -- ========================================================

    BEGIN

        -- Temporarily deactivate USD for this test.

        UPDATE public.currencies

        SET is_active = FALSE

        WHERE code = 'USD';


        -- Attempt to create an account using inactive USD.

        INSERT INTO public.accounts (

            user_id,
            account_number,
            account_type,
            balance,
            currency

        )

        VALUES (

            v_user_id,
            '9900000004',
            'current',
            0,
            'USD'

        );

        RAISE EXCEPTION
            'TEST 4 FAILED: Inactive currency accepted.';

    EXCEPTION

        WHEN check_violation THEN

            -- The nested exception also rolls back
            -- the temporary USD deactivation.

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                '%currently inactive%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 4 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 5: Prevent existing account currency changes.
    -- ========================================================

    BEGIN

        UPDATE public.accounts

        SET currency = 'USD'

        WHERE id = v_gbp_account_id;

        RAISE EXCEPTION
            'TEST 5 FAILED: Account currency was changed.';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                'Account currency cannot be changed%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 5 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 6: Reject excessive GBP transaction precision.
    -- ========================================================

    BEGIN

        INSERT INTO public.transactions (

            reference,
            destination_account_id,
            transaction_type,
            amount,
            currency,
            status,
            idempotency_key

        )

        VALUES (

            'CURRENCY-TEST-' || gen_random_uuid()::TEXT,
            v_gbp_account_id,
            'deposit',
            100.257,
            'GBP',
            'pending',
            gen_random_uuid()

        );

        RAISE EXCEPTION
            'TEST 6 FAILED: Invalid transaction precision accepted.';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                '%exceeds the permitted%decimal places%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 6 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 7: Reject mismatched transaction currency.
    -- ========================================================

    BEGIN

        -- Attempt to deposit USD into a GBP account.

        INSERT INTO public.transactions (

            reference,
            destination_account_id,
            transaction_type,
            amount,
            currency,
            status,
            idempotency_key

        )

        VALUES (

            'CURRENCY-TEST-' || gen_random_uuid()::TEXT,
            v_gbp_account_id,
            'deposit',
            100.00,
            'USD',
            'pending',
            gen_random_uuid()

        );

        RAISE EXCEPTION
            'TEST 7 FAILED: Currency mismatch accepted.';

    EXCEPTION

        WHEN foreign_key_violation THEN

            -- Confirm the intended composite foreign key
            -- caused the rejection.

            GET STACKED DIAGNOSTICS
                v_error_message = CONSTRAINT_NAME;

            IF v_error_message <>
                'fk_transaction_destination_currency'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 7 PASSED: Cross-currency deposit rejected.';

    END;


    -- ========================================================
    -- TEST 8: Accept valid GBP transaction precision.
    -- ========================================================

    INSERT INTO public.transactions (

        reference,
        destination_account_id,
        transaction_type,
        amount,
        currency,
        status,
        idempotency_key

    )

    VALUES (

        'CURRENCY-TEST-' || gen_random_uuid()::TEXT,
        v_gbp_account_id,
        'deposit',
        100.25,
        'GBP',
        'pending',
        gen_random_uuid()

    );

    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'TEST 8 PASSED: Valid GBP transaction accepted.';


    -- ========================================================
    -- TEST 9: Create a valid JPY account.
    -- ========================================================

    INSERT INTO public.accounts (

        user_id,
        account_number,
        account_type,
        balance,
        currency

    )

    VALUES (

        v_user_id,
        '9900000009',
        'current',
        0,
        'JPY'

    )
    RETURNING id INTO v_jpy_account_id;

    -- Create the corresponding customer liability ledger account.
    -- Ensure the JPY account satisfies the mandatory
    -- ledger account constraint when deferred checks execute.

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
        v_jpy_account_id,
        'CUSTOMER_' || v_jpy_account_id::TEXT,
        'Current Customer Liability Account - JPY',
        'liability',
        'customer',
        'credit',
        'JPY',
        NULL
    );

    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'TEST 9 PASSED: Valid JPY account created.';





    -- TEST 10: Accept a valid JPY transaction amount.


    INSERT INTO public.transactions (

        reference,
        destination_account_id,
        transaction_type,
        amount,
        currency,
        status,
        idempotency_key

    )

    VALUES (

        'CURRENCY-TEST-' || gen_random_uuid()::TEXT,
        v_jpy_account_id,
        'deposit',
        1500,
        'JPY',
        'pending',
        gen_random_uuid()

    );

    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'TEST 10 PASSED: Valid JPY transaction accepted.';


    -- ========================================================
    -- TEST 11: Reject fractional JPY transaction amounts.
    -- ========================================================

    BEGIN

        INSERT INTO public.transactions (

            reference,
            destination_account_id,
            transaction_type,
            amount,
            currency,
            status,
            idempotency_key

        )

        VALUES (

            'CURRENCY-TEST-' || gen_random_uuid()::TEXT,
            v_jpy_account_id,
            'deposit',
            1500.50,
            'JPY',
            'pending',
            gen_random_uuid()

        );

        RAISE EXCEPTION
            'TEST 11 FAILED: Fractional JPY amount accepted.';

    EXCEPTION

        WHEN check_violation THEN

            GET STACKED DIAGNOSTICS
                v_error_message = MESSAGE_TEXT;

            IF v_error_message NOT LIKE
                '%exceeds the permitted%decimal places%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 11 PASSED: %',
                v_error_message;

    END;


    -- ========================================================
    -- TEST 12: Prevent currency precision modification.
    -- ========================================================

    BEGIN

        UPDATE public.currencies

        SET decimal_places = 2

        WHERE code = 'JPY';

        RAISE EXCEPTION
            'TEST 12 FAILED: Currency precision was changed.';

    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 12 PASSED: Currency precision modification rejected.';

    END;


    -- ========================================================
    -- SECTION 2: VALIDATE DEFERRED CONSTRAINTS
    -- ========================================================

    -- Pending transactions must not have accounting journals.

    SET CONSTRAINTS ALL IMMEDIATE;


    -- Confirm all twelve currency tests passed.

    IF v_passed_tests <> 12 THEN

        RAISE EXCEPTION

            'CURRENCY INTEGRITY TEST FAILED: % of 12 tests passed.',

            v_passed_tests;

    END IF;


    RAISE NOTICE

        'CURRENCY INTEGRITY TEST PASSED: % of 12 tests successful.',

        v_passed_tests;

END;

$$;


-- Remove every temporary account and transaction.

ROLLBACK;


-- ============================================================
-- END OF MULTI-CURRENCY INTEGRITY TESTING
-- ============================================================
