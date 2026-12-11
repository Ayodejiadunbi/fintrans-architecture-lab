
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Expanded Currency Verification
--
-- PURPOSE:
-- Verify valid precision, invalid precision rejection,
-- complete deposits and financial reconciliation.
--
-- TOTAL: 72 tests across 24 supported currencies.
--
-- SAFETY:
-- Execute only against authorised testing databases.
-- Roll back all temporary financial records.
-- ============================================================

\set ON_ERROR_STOP on

BEGIN;

-- ============================================================
-- SECTION 1: DATABASE SAFETY GUARD
-- ============================================================

DO $$
BEGIN

    -- Prevent execution against unauthorised databases.
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN

        RAISE EXCEPTION
            'Unsafe database: currency verification aborted.';

    END IF;

END;
$$;


-- ============================================================
-- SECTION 2: CURRENCY AND FINANCIAL VERIFICATION
-- ============================================================

DO $$

DECLARE
    v_has_settlement BOOLEAN :=
        to_regprocedure('public.settle_financial_transaction(uuid,uuid)') IS NOT NULL;

    -- Store each currency definition.
    v_currency RECORD;

    -- Store customer and financial record identifiers.
    v_user_id UUID;
    v_account_id UUID;
    v_customer_ledger_id UUID;
    v_clearing_id UUID;
    v_transaction_id UUID;
    v_journal_id UUID;

    -- Store temporary account numbers.
    v_account_number TEXT;

    -- Store valid and invalid monetary amounts.
    v_valid_amount NUMERIC;
    v_invalid_amount NUMERIC;

    -- Store independently calculated financial balances.
    v_actual_balance NUMERIC;
    v_clearing_before NUMERIC;
    v_clearing_after NUMERIC;

    -- Track successful test executions.
    v_valid_passed INTEGER := 0;
    v_invalid_passed INTEGER := 0;
    v_deposit_passed INTEGER := 0;

BEGIN

    IF v_has_settlement THEN
        SELECT customer.user_id INTO STRICT v_user_id
        FROM public.customer_regulatory_profiles AS customer
        WHERE customer.risk_level = 'low'
          AND public.is_customer_service_eligible(customer.user_id, 'DEPOSIT')
        ORDER BY customer.user_id
        LIMIT 1;
    ELSE
        -- Retrieve an existing customer for temporary testing.
        SELECT id
        INTO STRICT v_user_id
        FROM public.users
        ORDER BY id
        LIMIT 1;
    END IF;


    -- Process every active supported currency.
    FOR v_currency IN

        SELECT code, decimal_places
        FROM public.currencies
        WHERE is_active = TRUE
        ORDER BY code

    LOOP

        -- ====================================================
        -- TEST CATEGORY 1: VALID CURRENCY PRECISION
        -- ====================================================

        -- Select valid and invalid amounts independently
        -- using the expected currency precision categories.

        IF v_currency.code IN (
            'JPY', 'UGX', 'RWF', 'XAF', 'XOF'
        ) THEN

            v_valid_amount := 1500;
            v_invalid_amount := 1500.50;

            IF v_currency.decimal_places <> 0 THEN
                RAISE EXCEPTION
                    'Incorrect precision definition for %.',
                    v_currency.code;
            END IF;

        ELSE

            v_valid_amount := 1500.50;
            v_invalid_amount := 1500.257;

            IF v_currency.decimal_places <> 2 THEN
                RAISE EXCEPTION
                    'Incorrect precision definition for %.',
                    v_currency.code;
            END IF;

        END IF;


        -- Verify acceptance of valid monetary precision.
        PERFORM public.validate_currency_precision(
            v_valid_amount,
            v_currency.code
        );

        v_valid_passed := v_valid_passed + 1;


        -- ====================================================
        -- TEST CATEGORY 2: INVALID CURRENCY PRECISION
        -- ====================================================

        BEGIN

            -- Attempt to validate an invalid amount.
            PERFORM public.validate_currency_precision(
                v_invalid_amount,
                v_currency.code
            );

            -- Fail if invalid precision is accepted.
            RAISE EXCEPTION
                'Invalid precision accepted for %.',
                v_currency.code;

        EXCEPTION

            WHEN check_violation THEN

                -- Confirm the expected rejection reason.
                IF SQLERRM NOT LIKE
                    '%exceeds the permitted%decimal places%'
                THEN
                    RAISE;
                END IF;

                v_invalid_passed := v_invalid_passed + 1;

        END;


        -- ====================================================
        -- TEST CATEGORY 3: COMPLETE FINANCIAL DEPOSIT
        -- ====================================================

        -- Defer financial constraints until all related
        -- accounting records have been constructed.
        SET CONSTRAINTS ALL DEFERRED;


        -- Retrieve the currency-specific clearing account.
        SELECT id
        INTO STRICT v_clearing_id
        FROM public.ledger_accounts
        WHERE account_code =
            'SYSTEM_CLEARING_' || TRIM(v_currency.code)
        AND currency = v_currency.code
        AND account_scope = 'system'
        AND system_account_type = 'clearing';


        -- Calculate the existing clearing asset balance.
        SELECT COALESCE(
            SUM(
                CASE
                    WHEN entry_type = 'debit' THEN amount
                    WHEN entry_type = 'credit' THEN -amount
                END
            ),
            0
        )
        INTO v_clearing_before
        FROM public.ledger_postings
        WHERE ledger_account_id = v_clearing_id;


        -- Generate an unused ten-digit test account number.
        SELECT LPAD(candidate::TEXT, 10, '0')
        INTO STRICT v_account_number
        FROM generate_series(
            9900000100::BIGINT,
            9900000999::BIGINT
        ) AS numbers(candidate)
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.accounts
            WHERE account_number =
                LPAD(candidate::TEXT, 10, '0')
        )
        ORDER BY candidate
        LIMIT 1;


        -- Create a temporary customer account.
        INSERT INTO public.accounts (
            user_id,
            account_number,
            account_type,
            balance,
            currency
        )
        VALUES (
            v_user_id,
            v_account_number,
            'current',
            0,
            v_currency.code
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
            currency
        )
        VALUES (
            v_account_id,
            'CUSTOMER_' || v_account_id::TEXT,
            'Temporary Currency Verification Account',
            'liability',
            'customer',
            'credit',
            v_currency.code
        )
        RETURNING id INTO v_customer_ledger_id;


        -- Create a completed simulated deposit.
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
            'CURRENCY-TEST-' || gen_random_uuid()::TEXT,
            v_account_id,
            'deposit',
            v_valid_amount,
            v_currency.code,
            'pending',
            'Temporary expanded currency verification',
            gen_random_uuid()
        )
        RETURNING id INTO v_transaction_id;

        IF v_has_settlement THEN
            PERFORM public.settle_financial_transaction(v_transaction_id, v_user_id);
        ELSE
            UPDATE public.transactions SET status = 'completed', completed_at = clock_timestamp()
            WHERE id = v_transaction_id;
        END IF;


        -- Create the accounting journal.
        INSERT INTO public.ledger_journals (
            transaction_id,
            description,
            currency
        )
        VALUES (
            v_transaction_id,
            'Temporary currency deposit journal',
            v_currency.code
        )
        RETURNING id INTO v_journal_id;


        -- Record balanced double-entry postings.
        -- Debit the clearing asset.
        -- Credit the customer liability.
        INSERT INTO public.ledger_postings (
            journal_id,
            ledger_account_id,
            entry_type,
            amount,
            currency
        )
        VALUES
        (
            v_journal_id,
            v_clearing_id,
            'debit',
            v_valid_amount,
            v_currency.code
        ),
        (
            v_journal_id,
            v_customer_ledger_id,
            'credit',
            v_valid_amount,
            v_currency.code
        );


        -- Update the operational customer account balance.
        IF NOT v_has_settlement THEN
            UPDATE public.accounts
            SET
                balance = balance + v_valid_amount,
                updated_at = NOW()
            WHERE id = v_account_id;
        END IF;


        -- Execute all deferred financial constraints.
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
        WHERE ledger_account_id = v_customer_ledger_id;


        -- Independently calculate the updated clearing balance.
        SELECT COALESCE(
            SUM(
                CASE
                    WHEN entry_type = 'debit' THEN amount
                    WHEN entry_type = 'credit' THEN -amount
                END
            ),
            0
        )
        INTO v_clearing_after
        FROM public.ledger_postings
        WHERE ledger_account_id = v_clearing_id;


        -- Verify the customer and clearing balances.
        IF v_actual_balance IS DISTINCT FROM v_valid_amount

        OR (v_clearing_after - v_clearing_before)
            IS DISTINCT FROM v_valid_amount

        OR NOT EXISTS (
            SELECT 1
            FROM public.accounts
            WHERE id = v_account_id
            AND balance = v_actual_balance
            AND currency = v_currency.code
        )

        THEN

            RAISE EXCEPTION
                'Deposit reconciliation failed for %.',
                v_currency.code;

        END IF;


        -- Record successful deposit reconciliation.
        v_deposit_passed := v_deposit_passed + 1;

        RAISE NOTICE
            'PASSED: % - precision, rejection and deposit reconciliation.',
            v_currency.code;

    END LOOP;


    -- ========================================================
    -- SECTION 3: FINAL TEST ASSERTIONS
    -- ========================================================

    -- Ensure all three test categories covered 24 currencies.
    IF v_valid_passed <> 24
    OR v_invalid_passed <> 24
    OR v_deposit_passed <> 24
    THEN

        RAISE EXCEPTION
            'Incomplete expanded currency verification.';

    END IF;


    -- Display the final verification results.
    RAISE NOTICE
        'VALID PRECISION: % OF 24 PASSED',
        v_valid_passed;

    RAISE NOTICE
        'INVALID PRECISION: % OF 24 PASSED',
        v_invalid_passed;

    RAISE NOTICE
        'DEPOSIT RECONCILIATION: % OF 24 PASSED',
        v_deposit_passed;

    RAISE NOTICE
        'EXPANDED CURRENCY VERIFICATION: % OF 72 PASSED',
        v_valid_passed + v_invalid_passed + v_deposit_passed;

END;
$$;


-- Remove all temporary financial records.
ROLLBACK;

\echo 'EXPANDED CURRENCY VERIFICATION COMPLETED'

