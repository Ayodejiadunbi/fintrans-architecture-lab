
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Mandatory Journal and Double-Entry Integrity Testing
--
-- PURPOSE:
-- Verify that PostgreSQL rejects incomplete, unbalanced
-- and incorrectly constructed financial accounting entries.
--
-- All test transactions will be rolled back.
-- ============================================================

BEGIN;

DO $$

DECLARE
    v_has_settlement BOOLEAN :=
        to_regprocedure('public.settle_financial_transaction(uuid,uuid)') IS NOT NULL;
    v_user_id UUID;

    -- Store existing customer and system account identifiers.

    v_customer_account_id UUID;
    v_customer_ledger_id UUID;
    v_clearing_ledger_id UUID;

    -- Store temporary financial record identifiers.

    v_transaction_id UUID;
    v_journal_id UUID;

    -- Store the current test number.

    v_test_number INTEGER;

    -- Store the number of successful tests.

    v_passed_tests INTEGER := 0;

    -- Store PostgreSQL error details.

    v_error_message TEXT;

BEGIN

    -- ========================================================
    -- SECTION 1: PREPARE TEST DATA
    -- ========================================================

    IF v_has_settlement THEN
        SELECT customer.user_id INTO STRICT v_user_id
        FROM public.customer_regulatory_profiles AS customer
        WHERE customer.risk_level = 'low'
          AND public.is_customer_service_eligible(customer.user_id, 'DEPOSIT') AND EXISTS (SELECT 1 FROM public.accounts WHERE user_id = customer.user_id AND currency = 'GBP' AND is_active)
        ORDER BY customer.user_id
        LIMIT 1;
    END IF;

    -- Retrieve an existing GBP customer account
    -- and its associated liability ledger.

    SELECT
        a.id,
        la.id

    INTO STRICT
        v_customer_account_id,
        v_customer_ledger_id

    FROM public.accounts AS a

    INNER JOIN public.ledger_accounts AS la

        ON la.account_id = a.id

    WHERE a.currency = 'GBP'

    AND a.is_active = TRUE
    AND (NOT v_has_settlement OR a.user_id = v_user_id)

    AND la.account_scope = 'customer'

    AND la.account_category = 'liability'

    ORDER BY a.id

    LIMIT 1;


    -- Retrieve the GBP system clearing asset account.

    SELECT id

    INTO STRICT v_clearing_ledger_id

    FROM public.ledger_accounts

    WHERE account_code = 'SYSTEM_CLEARING_GBP'

    AND account_scope = 'system'

    AND account_category = 'asset';


    -- ========================================================
    -- SECTION 2: EXECUTE SEVEN ACCOUNTING TESTS
    -- ========================================================

    FOR v_test_number IN 1..7 LOOP

        BEGIN

            -- Defer accounting constraints until all
            -- required financial records have been inserted.

            SET CONSTRAINTS ALL DEFERRED;


            -- Generate unique identifiers for this test.

            v_transaction_id := gen_random_uuid();

            v_journal_id := gen_random_uuid();


            -- Create a temporary completed GBP deposit.

            INSERT INTO public.transactions (

                id,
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

                v_transaction_id,

                'INTEGRITY-TEST-' ||
                    gen_random_uuid()::TEXT,

                v_customer_account_id,

                'deposit',

                100.00,

                'GBP',

                'pending',

                'Temporary financial integrity test',

                gen_random_uuid()

            );

            IF v_has_settlement THEN
                PERFORM public.settle_financial_transaction(v_transaction_id, v_user_id);
            ELSE
                UPDATE public.transactions SET status = 'completed', completed_at = clock_timestamp()
                WHERE id = v_transaction_id;
            END IF;


            -- ================================================
            -- TEST 1: Completed transaction without journal.
            -- ================================================

            IF v_test_number > 1 THEN

                -- Create the accounting journal for tests 2-7.

                INSERT INTO public.ledger_journals (

                    id,
                    transaction_id,
                    description,
                    currency

                )

                VALUES (

                    v_journal_id,

                    v_transaction_id,

                    'Temporary accounting integrity test',

                    'GBP'

                );

            END IF;


            -- ================================================
            -- TEST 2: Journal without postings.
            -- TEST 3: Journal with one posting.
            -- ================================================

            IF v_test_number >= 3 THEN

                -- Create the debit posting.
                --
                -- Test 5 deliberately uses an incorrect amount.
                -- Test 6 deliberately uses the wrong account.

                INSERT INTO public.ledger_postings (

                    journal_id,
                    ledger_account_id,
                    entry_type,
                    amount,
                    currency

                )

                VALUES (

                    v_journal_id,

                    CASE

                        WHEN v_test_number = 6

                            THEN v_customer_ledger_id

                        ELSE v_clearing_ledger_id

                    END,

                    'debit',

                    CASE

                        WHEN v_test_number = 5

                            THEN 90.00

                        ELSE 100.00

                    END,

                    'GBP'

                );

            END IF;


            -- ================================================
            -- TEST 4: Unequal debit and credit amounts.
            -- TEST 5: Equal but incorrect posting amounts.
            -- TEST 6: Incorrect debit and credit accounts.
            -- TEST 7: Correct accounting entries.
            -- ================================================

            IF v_test_number >= 4 THEN

                -- Create the corresponding credit posting.

                INSERT INTO public.ledger_postings (

                    journal_id,
                    ledger_account_id,
                    entry_type,
                    amount,
                    currency

                )

                VALUES (

                    v_journal_id,

                    CASE

                        WHEN v_test_number = 6

                            THEN v_clearing_ledger_id

                        ELSE v_customer_ledger_id

                    END,

                    'credit',

                    CASE

                        WHEN v_test_number IN (4, 5)

                            THEN 90.00

                        ELSE 100.00

                    END,

                    'GBP'

                );

            END IF;


            -- For the valid test, update the operational
            -- account balance to match the temporary deposit.

            IF v_test_number = 7 AND NOT v_has_settlement THEN

                UPDATE public.accounts

                SET

                    balance = balance + 100.00,

                    updated_at = NOW()

                WHERE id = v_customer_account_id;

            END IF;


            -- Force PostgreSQL to execute all deferred
            -- accounting integrity constraint triggers.

            SET CONSTRAINTS ALL IMMEDIATE;


            -- Tests 1-6 must never reach this point.

            IF v_test_number < 7 THEN

                RAISE EXCEPTION

                    'TEST % FAILED: Invalid accounting operation was accepted.',

                    v_test_number;

            END IF;


            -- Test 7 must successfully reach this point.
            -- Raise a dedicated test-only exception to undo
            -- its temporary financial records and balance update.

            RAISE EXCEPTION

                'VALID_TRANSACTION_TEST_ROLLBACK'

                USING ERRCODE = 'P7777';


        EXCEPTION

            -- Handle expected accounting constraint violations.

            WHEN check_violation THEN

                -- Capture the actual PostgreSQL error message.

                GET STACKED DIAGNOSTICS

                    v_error_message = MESSAGE_TEXT;


                -- A valid transaction must not be rejected.

                IF v_test_number = 7 THEN

                    RAISE EXCEPTION

                        'TEST 7 FAILED: Valid transaction rejected: %',

                        v_error_message;

                END IF;


                IF NOT (CASE v_test_number
                    WHEN 1 THEN v_error_message LIKE 'Completed transaction % requires exactly one journal.'
                    WHEN 2 THEN v_error_message LIKE 'Journal % must contain exactly one debit and one credit.'
                    WHEN 3 THEN v_error_message LIKE 'Journal % must contain exactly one debit and one credit.'
                    WHEN 4 THEN v_error_message LIKE 'Unbalanced journal %'
                    WHEN 5 THEN v_error_message LIKE 'Journal % does not match transaction %'
                    WHEN 6 THEN v_error_message LIKE 'Journal % does not match transaction %'
                    ELSE FALSE
                END) THEN
                    RAISE;
                END IF;

                -- Count the successfully rejected operation.

                v_passed_tests := v_passed_tests + 1;


                RAISE NOTICE

                    'TEST % PASSED: %',

                    v_test_number,

                    v_error_message;


            -- Handle the intentional rollback of test 7.

            WHEN SQLSTATE 'P7777' THEN

                IF v_test_number <> 7

                OR SQLERRM <> 'VALID_TRANSACTION_TEST_ROLLBACK'

                THEN

                    RAISE;

                END IF;


                v_passed_tests := v_passed_tests + 1;


                RAISE NOTICE

                    'TEST 7 PASSED: Valid accounting transaction accepted and safely rolled back.';


        END;

    END LOOP;


    -- ========================================================
    -- SECTION 3: VERIFY FINAL TEST RESULTS
    -- ========================================================

    -- Ensure that all seven tests completed successfully.

    IF v_passed_tests <> 7 THEN

        RAISE EXCEPTION

            'JOURNAL INTEGRITY TEST FAILED: % of 7 tests passed.',

            v_passed_tests;

    END IF;


    RAISE NOTICE

        'JOURNAL INTEGRITY TEST PASSED: % of 7 tests successful.',

        v_passed_tests;


END;

$$;


-- Roll back the outer transaction as an additional safeguard.

ROLLBACK;


-- ============================================================
-- END OF JOURNAL INTEGRITY TESTING
-- ============================================================
