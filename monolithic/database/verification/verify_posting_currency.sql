
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Ledger Posting Currency Integrity Testing
--
-- PURPOSE:
-- Verify currency consistency, monetary precision,
-- valid posting amounts and complete JPY accounting.
--
-- SAFETY:
-- All temporary financial records will be rolled back.
-- ============================================================

BEGIN;

DO $$

DECLARE
    v_has_settlement BOOLEAN :=
        to_regprocedure('public.settle_financial_transaction(uuid,uuid)') IS NOT NULL;

    -- Store existing customer and ledger identifiers.

    v_user_id UUID;
    v_gbp_journal_id UUID;
    v_gbp_ledger_id UUID;
    v_usd_ledger_id UUID;
    v_jpy_clearing_id UUID;

    -- Store temporary JPY financial record identifiers.

    v_jpy_account_id UUID;
    v_jpy_customer_ledger_id UUID;
    v_jpy_transaction_id UUID;
    v_jpy_journal_id UUID;

    -- Store test execution information.

    v_test_number INTEGER;
    v_passed_tests INTEGER := 0;
    v_error_message TEXT;
    v_constraint_name TEXT;
    v_actual_balance NUMERIC;

    -- Define invalid posting amounts.

    v_invalid_amounts NUMERIC[] := ARRAY[
        0::NUMERIC,
        -100::NUMERIC,
        'NaN'::NUMERIC,
        'Infinity'::NUMERIC
    ];

BEGIN

    -- ========================================================
    -- SECTION 1: PREPARE TEST FIXTURES
    -- ========================================================

    IF v_has_settlement THEN
        SELECT customer.user_id INTO STRICT v_user_id
        FROM public.customer_regulatory_profiles AS customer
        WHERE customer.risk_level = 'low'
          AND public.is_customer_service_eligible(customer.user_id, 'DEPOSIT')
        ORDER BY customer.user_id
        LIMIT 1;
    ELSE
        -- Retrieve an existing customer.

        SELECT id
        INTO STRICT v_user_id
        FROM public.users
        ORDER BY id
        LIMIT 1;
    END IF;


    -- Retrieve an existing GBP journal.

    SELECT id
    INTO STRICT v_gbp_journal_id
    FROM public.ledger_journals
    WHERE currency = 'GBP'
    ORDER BY id
    LIMIT 1;


    -- Retrieve a GBP ledger account that does not already
    -- have a debit posting in the selected journal.
    -- This prevents an unrelated unique constraint failure.

    SELECT la.id
    INTO STRICT v_gbp_ledger_id
    FROM public.ledger_accounts AS la
    WHERE la.currency = 'GBP'
    AND NOT EXISTS (

        SELECT 1
        FROM public.ledger_postings AS lp
        WHERE lp.journal_id = v_gbp_journal_id
        AND lp.ledger_account_id = la.id
        AND lp.entry_type = 'debit'

    )
    ORDER BY la.id
    LIMIT 1;


    -- Retrieve the USD system clearing account.

    SELECT id
    INTO STRICT v_usd_ledger_id
    FROM public.ledger_accounts
    WHERE account_code = 'SYSTEM_CLEARING_USD';


    -- Retrieve the JPY system clearing account.

    SELECT id
    INTO STRICT v_jpy_clearing_id
    FROM public.ledger_accounts
    WHERE account_code = 'SYSTEM_CLEARING_JPY';


    -- ========================================================
    -- TEST 1: REJECT EXCESSIVE GBP POSTING PRECISION
    -- ========================================================

    BEGIN

        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES (
            v_gbp_journal_id,
            v_gbp_ledger_id,
            'debit',
            100.257,
            'GBP'
        );

        RAISE EXCEPTION
            'TEST 1 FAILED: Invalid GBP precision accepted.';

    EXCEPTION

        WHEN check_violation THEN

            -- Confirm the currency precision trigger
            -- caused the rejection.

            IF SQLERRM NOT LIKE
                '%exceeds the permitted%decimal places%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE 'TEST 1 PASSED: %', SQLERRM;

    END;


    -- ========================================================
    -- TEST 2: REJECT JOURNAL CURRENCY MISMATCH
    -- ========================================================

    BEGIN

        -- Attempt to insert a USD posting into a GBP journal.

        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES (
            v_gbp_journal_id,
            v_usd_ledger_id,
            'debit',
            100,
            'USD'
        );

        RAISE EXCEPTION
            'TEST 2 FAILED: Journal currency mismatch accepted.';

    EXCEPTION

        WHEN foreign_key_violation THEN

            -- Capture the foreign key responsible
            -- for rejecting the posting.

            GET STACKED DIAGNOSTICS
                v_constraint_name = CONSTRAINT_NAME;

            RAISE NOTICE
                'TEST 2 PASSED: Journal currency mismatch rejected by %.',
                v_constraint_name;

            v_passed_tests := v_passed_tests + 1;

    END;


    -- ========================================================
    -- TEST 3: REJECT LEDGER ACCOUNT CURRENCY MISMATCH
    -- ========================================================

    BEGIN

        -- The journal and posting use GBP,
        -- but the ledger account uses USD.

        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES (
            v_gbp_journal_id,
            v_usd_ledger_id,
            'debit',
            100,
            'GBP'
        );

        RAISE EXCEPTION
            'TEST 3 FAILED: Ledger currency mismatch accepted.';

    EXCEPTION

        WHEN foreign_key_violation THEN

            GET STACKED DIAGNOSTICS
                v_constraint_name = CONSTRAINT_NAME;

            RAISE NOTICE
                'TEST 3 PASSED: Ledger currency mismatch rejected by %.',
                v_constraint_name;

            v_passed_tests := v_passed_tests + 1;

    END;


    -- ========================================================
    -- TEST 4: REJECT UNSUPPORTED POSTING CURRENCY
    -- ========================================================

    BEGIN

        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES (
            v_gbp_journal_id,
            v_gbp_ledger_id,
            'debit',
            100,
            'XYZ'
        );

        RAISE EXCEPTION
            'TEST 4 FAILED: Unsupported currency accepted.';

    EXCEPTION

        WHEN check_violation THEN

            IF SQLERRM NOT LIKE 'Unsupported currency:%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE 'TEST 4 PASSED: %', SQLERRM;

    END;


    -- ========================================================
    -- TESTS 5-8: REJECT INVALID FINANCIAL AMOUNTS
    -- ========================================================

    -- Iterate through zero, negative, NaN and Infinity.

    FOR v_test_number IN 1..4 LOOP

        BEGIN

            INSERT INTO public.ledger_postings (
                journal_id,
                ledger_account_id,
                entry_type,
                amount,
                currency
            )
            VALUES (
                v_gbp_journal_id,
                v_gbp_ledger_id,
                'debit',
                v_invalid_amounts[v_test_number],
                'GBP'
            );

            RAISE EXCEPTION
                'TEST % FAILED: Invalid amount accepted.',
                v_test_number + 4;

        EXCEPTION

            WHEN check_violation THEN

                -- Capture the error and constraint details.

                GET STACKED DIAGNOSTICS
                    v_error_message = MESSAGE_TEXT,
                    v_constraint_name = CONSTRAINT_NAME;

                -- Zero and negative amounts must fail
                -- the posting amount CHECK constraint.

                IF v_test_number <= 2
                AND v_constraint_name IS DISTINCT FROM
                    'valid_ledger_posting_amount'
                THEN
                    RAISE;
                END IF;

                -- Non-finite amounts must be rejected by
                -- the precision validator or amount constraint.

                IF v_test_number > 2
                AND v_constraint_name IS DISTINCT FROM
                    'valid_ledger_posting_amount'
                AND v_error_message IS DISTINCT FROM
                    'Invalid financial numeric value.'
                THEN
                    RAISE;
                END IF;

                v_passed_tests := v_passed_tests + 1;

                RAISE NOTICE
                    'TEST % PASSED: Invalid amount % rejected. Reason: %',
                    v_test_number + 4,
                    v_invalid_amounts[v_test_number],
                    v_error_message;

        END;

    END LOOP;


    -- ========================================================
    -- TEST 9: COMPLETE A VALID JPY DEPOSIT
    -- ========================================================

    -- Allow the accounting records to be constructed
    -- before validating deferred financial constraints.

    SET CONSTRAINTS ALL DEFERRED;


    -- Create a temporary JPY customer account.

    INSERT INTO public.accounts (
        user_id,
        account_number,
        account_type,
        balance,
        currency
    )
    VALUES (
        v_user_id,
        '9900000019',
        'current',
        0,
        'JPY'
    )
    RETURNING id INTO v_jpy_account_id;


    -- Create the corresponding customer liability ledger.

    INSERT INTO public.ledger_accounts (
        account_id,
        account_code,
        account_name,
        account_category,
        account_scope,
        normal_balance,
        currency
    )
    VALUES (
        v_jpy_account_id,
        'CUSTOMER_' || v_jpy_account_id::TEXT,
        'Temporary JPY Customer Liability',
        'liability',
        'customer',
        'credit',
        'JPY'
    )
    RETURNING id INTO v_jpy_customer_ledger_id;


    -- Create a completed simulated deposit of 1500 yen.

    INSERT INTO public.transactions (
        reference,
        destination_account_id,
        transaction_type,
        amount,
        currency,
        status,
        description,
        idempotency_key
    )
    VALUES (
        'POSTING-TEST-' || gen_random_uuid()::TEXT,
        v_jpy_account_id,
        'deposit',
        1500,
        'JPY',
        'pending',
        'Temporary JPY accounting test',
        gen_random_uuid()
    )
    RETURNING id INTO v_jpy_transaction_id;

    IF v_has_settlement THEN
        PERFORM public.settle_financial_transaction(v_jpy_transaction_id, v_user_id);
    ELSE
        UPDATE public.transactions SET status = 'completed', completed_at = clock_timestamp()
        WHERE id = v_jpy_transaction_id;
    END IF;


    -- Create the accounting journal for the deposit.

    INSERT INTO public.ledger_journals (
        transaction_id,
        description,
        currency
    )
    VALUES (
        v_jpy_transaction_id,
        'Temporary JPY deposit journal',
        'JPY'
    )
    RETURNING id INTO v_jpy_journal_id;


    -- Debit the system clearing asset account.
    -- Credit the customer liability account.
    -- Both postings must use the same currency and amount.

    INSERT INTO public.ledger_postings (
        journal_id,
        ledger_account_id,
        entry_type,
        amount,
        currency
    )
    VALUES
    (
        v_jpy_journal_id,
        v_jpy_clearing_id,
        'debit',
        1500,
        'JPY'
    ),
    (
        v_jpy_journal_id,
        v_jpy_customer_ledger_id,
        'credit',
        1500,
        'JPY'
    );


    -- Update the operational customer account balance.

    IF NOT v_has_settlement THEN
        UPDATE public.accounts
        SET
            balance = balance + 1500,
            updated_at = NOW()
        WHERE id = v_jpy_account_id;
    END IF;


    -- Force all deferred financial constraints to execute.

    SET CONSTRAINTS ALL IMMEDIATE;


    -- Independently calculate the customer ledger balance.

    SELECT COALESCE(

        SUM(
            CASE
                WHEN entry_type = 'credit' THEN amount
                WHEN entry_type = 'debit' THEN -amount
            END
        ),

        0

    )
    INTO v_actual_balance
    FROM public.ledger_postings
    WHERE ledger_account_id = v_jpy_customer_ledger_id;


    -- Confirm that the operational and ledger balances agree.

    IF v_actual_balance IS DISTINCT FROM 1500
    OR NOT EXISTS (

        SELECT 1
        FROM public.accounts
        WHERE id = v_jpy_account_id
        AND balance = v_actual_balance

    )
    THEN

        RAISE EXCEPTION
            'TEST 9 FAILED: JPY reconciliation failed.';

    END IF;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'TEST 9 PASSED: Complete JPY deposit accepted and reconciled. Balance: % JPY.',
        v_actual_balance;


    -- ========================================================
    -- TEST 10: REJECT FRACTIONAL JPY POSTINGS
    -- ========================================================

    BEGIN

        -- Use an unused posting direction to avoid
        -- an unrelated duplicate posting violation.

        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES (
            v_jpy_journal_id,
            v_jpy_customer_ledger_id,
            'debit',
            1500.50,
            'JPY'
        );

        RAISE EXCEPTION
            'TEST 10 FAILED: Fractional JPY posting accepted.';

    EXCEPTION

        WHEN check_violation THEN

            IF SQLERRM NOT LIKE
                '%exceeds the permitted%decimal places%'
            THEN
                RAISE;
            END IF;

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE 'TEST 10 PASSED: %', SQLERRM;

    END;


    -- ========================================================
    -- FINAL TEST VALIDATION
    -- ========================================================

    IF v_passed_tests <> 10 THEN

        RAISE EXCEPTION
            'POSTING CURRENCY TEST FAILED: % of 10 tests passed.',
            v_passed_tests;

    END IF;


    RAISE NOTICE
        'POSTING CURRENCY TEST PASSED: % of 10 tests successful.',
        v_passed_tests;

END;

$$;


-- Remove all temporary accounts, transactions,
-- journals, postings and balance changes.

ROLLBACK;

-- ============================================================
-- END OF LEDGER POSTING CURRENCY INTEGRITY TESTING
-- ============================================================
