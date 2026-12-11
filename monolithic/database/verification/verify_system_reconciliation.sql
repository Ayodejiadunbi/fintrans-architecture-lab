
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Automated System Account Reconciliation
--
-- PURPOSE:
-- Verify that system clearing accounts accurately represent
-- completed financial transactions and customer liabilities.
--
-- SAFETY:
-- Execute all assertions using a consistent read-only
-- database snapshot.
--
-- SCOPE:
-- Deposits, withdrawals and same-currency transfers.
-- Foreign exchange and external settlement are not yet
-- included in this reconciliation model.
-- ============================================================


\ir reconciliation_postings.sql

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;


DO $$

DECLARE

    -- Count successfully completed financial assertions.

    v_passed_tests INTEGER := 0;

    -- Store the number of invalid financial records.

    v_invalid_count BIGINT;

    -- Store the total number of supported currencies.

    v_currency_count BIGINT;

    -- Store the current currency during reconciliation.

    v_currency RECORD;

    -- Store the system clearing account balance.

    v_clearing_balance NUMERIC;

    -- Store the expected balance from completed transactions.

    v_transaction_balance NUMERIC;

    -- Store the combined operational customer balances.

    v_customer_balance NUMERIC;

    -- Store the combined customer accounting liabilities.

    v_customer_ledger_balance NUMERIC;


BEGIN

    -- ========================================================
    -- ASSERTION 1: SYSTEM CLEARING ACCOUNT COVERAGE
    -- ========================================================

    -- Every supported currency must have exactly one
    -- system clearing account.
    --
    -- Starting from the currencies table allows us to detect
    -- missing clearing accounts.

    SELECT COUNT(*)

    INTO v_invalid_count

    FROM public.currencies AS c

    WHERE (

        SELECT COUNT(*)

        FROM public.ledger_accounts AS la

        WHERE la.currency = c.code

        AND la.account_scope = 'system'

        AND la.system_account_type = 'clearing'

    ) <> 1;


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 1 FAILED: % currencies have invalid clearing account coverage.',
            v_invalid_count;

    END IF;


    -- Count the currencies available in the database.

    SELECT COUNT(*)

    INTO v_currency_count

    FROM public.currencies;


    -- Prevent an empty currency reference table from
    -- producing a misleading successful result.

    IF v_currency_count = 0 THEN

        RAISE EXCEPTION
            'ASSERTION 1 FAILED: No supported currencies exist.';

    END IF;


    v_passed_tests := v_passed_tests + 1;


    RAISE NOTICE
        'ASSERTION 1 PASSED: All % currencies have exactly one clearing account.',
        v_currency_count;


    -- ========================================================
    -- ASSERTION 2: CLEARING ACCOUNT CLASSIFICATION
    -- ========================================================

    -- Clearing accounts must be system-owned assets
    -- with a normal debit balance.
    --
    -- They must not belong to an individual customer.

    SELECT COUNT(*)

    INTO v_invalid_count

    FROM public.ledger_accounts

    WHERE system_account_type = 'clearing'

    AND (

        account_scope IS DISTINCT FROM 'system'

        OR account_category IS DISTINCT FROM 'asset'

        OR normal_balance IS DISTINCT FROM 'debit'

        OR account_id IS NOT NULL

    );


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 2 FAILED: % clearing accounts have invalid classifications.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;


    RAISE NOTICE
        'ASSERTION 2 PASSED: All clearing accounts are correctly classified.';


    -- ========================================================
    -- ASSERTION 3: CLEARING ACCOUNT CODE INTEGRITY
    -- ========================================================

    -- Ensure that each clearing account code contains
    -- its associated currency.
    --
    -- Example: SYSTEM_CLEARING_GBP.

    SELECT COUNT(*)

    INTO v_invalid_count

    FROM public.ledger_accounts

    WHERE system_account_type = 'clearing'

    AND account_code IS DISTINCT FROM

        ('SYSTEM_CLEARING_' || TRIM(currency));


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 3 FAILED: % clearing account codes are invalid.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;


    RAISE NOTICE
        'ASSERTION 3 PASSED: All clearing account codes match their currencies.';


    -- ========================================================
    -- ASSERTIONS 4, 5 AND 6:
    -- PER-CURRENCY FINANCIAL RECONCILIATION
    -- ========================================================

    -- Process each currency independently.
    --
    -- Never combine balances belonging to different currencies.

    FOR v_currency IN

        SELECT code

        FROM public.currencies

        ORDER BY code

    LOOP

        -- ====================================================
        -- CALCULATE SYSTEM CLEARING BALANCE
        -- ====================================================

        -- Clearing accounts are assets.
        --
        -- Asset balance = total debits minus total credits.

        SELECT COALESCE(

            SUM(

                CASE

                    WHEN lp.entry_type = 'debit'
                        THEN lp.amount

                    WHEN lp.entry_type = 'credit'
                        THEN -lp.amount

                    ELSE 0

                END

            ),

            0

        )

        INTO v_clearing_balance

        FROM public.ledger_accounts AS la

        LEFT JOIN public.ledger_postings AS lp

            ON lp.ledger_account_id = la.id

            AND lp.currency = la.currency

        WHERE la.account_scope = 'system'

        AND la.system_account_type = 'clearing'

        AND la.currency = v_currency.code;


        -- ====================================================
        -- CALCULATE EXPECTED TRANSACTION BALANCE
        -- ====================================================

        -- Completed deposits increase system funds.
        -- Completed withdrawals decrease system funds.
        -- Internal transfers do not change system funds.

        SELECT COALESCE(

            SUM(

                CASE

                    WHEN transaction_type = 'deposit'
                        THEN amount

                    WHEN transaction_type = 'withdrawal'
                        THEN -amount

                    ELSE 0

                END

            ),

            0

        )

        INTO v_transaction_balance

        FROM public.transactions

        WHERE status = 'completed'

        AND currency = v_currency.code;


        -- ====================================================
        -- CALCULATE CUSTOMER OPERATIONAL BALANCES
        -- ====================================================

        -- Add all customer account balances for this currency.
        --
        -- Inactive accounts are included because their funds
        -- remain financial liabilities.

        SELECT COALESCE(SUM(a.balance - COALESCE(fx.delta, 0)), 0)
        INTO v_customer_balance
        FROM public.accounts a
        LEFT JOIN pg_temp.fintrans_fx_customer_deltas fx ON fx.account_id = a.id
        WHERE a.currency = v_currency.code;


        -- ====================================================
        -- CALCULATE CUSTOMER LEDGER LIABILITIES
        -- ====================================================

        -- Customer accounts are liabilities.
        --
        -- Liability balance = total credits minus total debits.

        SELECT COALESCE(

            SUM(

                CASE

                    WHEN lp.entry_type = 'credit'
                        THEN lp.amount

                    WHEN lp.entry_type = 'debit'
                        THEN -lp.amount

                    ELSE 0

                END

            ),

            0

        )

        INTO v_customer_ledger_balance

        FROM public.ledger_accounts AS la

        LEFT JOIN public.ledger_postings AS lp

            ON lp.ledger_account_id = la.id

            AND lp.currency = la.currency

        WHERE la.account_scope = 'customer'

        AND la.account_category = 'liability'

        AND la.currency = v_currency.code;


        -- ====================================================
        -- ASSERTION 4: TRANSACTION RECONCILIATION
        -- ====================================================

        IF v_clearing_balance IS DISTINCT FROM
            v_transaction_balance
        THEN

            RAISE EXCEPTION
                'ASSERTION 4 FAILED: Currency %, clearing balance %, transaction balance %.',
                v_currency.code,
                v_clearing_balance,
                v_transaction_balance;

        END IF;


        -- ====================================================
        -- ASSERTION 5: OPERATIONAL BALANCE RECONCILIATION
        -- ====================================================

        IF v_clearing_balance IS DISTINCT FROM
            v_customer_balance
        THEN

            RAISE EXCEPTION
                'ASSERTION 5 FAILED: Currency %, clearing balance %, customer balance %.',
                v_currency.code,
                v_clearing_balance,
                v_customer_balance;

        END IF;


        -- ====================================================
        -- ASSERTION 6: CUSTOMER LIABILITY RECONCILIATION
        -- ====================================================

        IF v_clearing_balance IS DISTINCT FROM
            v_customer_ledger_balance
        THEN

            RAISE EXCEPTION
                'ASSERTION 6 FAILED: Currency %, clearing balance %, customer ledger balance %.',
                v_currency.code,
                v_clearing_balance,
                v_customer_ledger_balance;

        END IF;


        -- Display successful reconciliation for this currency.

        RAISE NOTICE
            'CURRENCY % RECONCILED: Clearing %, Transactions %, Customer balances %, Ledger liabilities %.',
            v_currency.code,
            v_clearing_balance,
            v_transaction_balance,
            v_customer_balance,
            v_customer_ledger_balance;


    END LOOP;


    -- Count assertions 4, 5 and 6 only after every
    -- supported currency has passed all three checks.

    v_passed_tests := v_passed_tests + 3;


    RAISE NOTICE
        'ASSERTION 4 PASSED: All clearing balances match completed transactions.';

    RAISE NOTICE
        'ASSERTION 5 PASSED: All clearing balances match customer operational balances.';

    RAISE NOTICE
        'ASSERTION 6 PASSED: All clearing balances match customer ledger liabilities.';


    -- ========================================================
    -- FINAL VERIFICATION STATUS
    -- ========================================================

    IF v_passed_tests <> 6 THEN

        RAISE EXCEPTION
            'SYSTEM RECONCILIATION FAILED: % of 6 assertions passed.',
            v_passed_tests;

    END IF;


    RAISE NOTICE
        'SYSTEM RECONCILIATION PASSED: % of 6 assertions successful across % currencies.',
        v_passed_tests,
        v_currency_count;


END;

$$;


-- Complete the read-only verification transaction.

COMMIT;


-- ============================================================
-- END OF AUTOMATED SYSTEM ACCOUNT RECONCILIATION
-- ============================================================
