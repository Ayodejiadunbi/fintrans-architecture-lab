
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Customer Financial Reconciliation
--
-- PURPOSE:
-- Independently reconstruct customer account balances
-- from double-entry ledger postings and compare them
-- against operational account balances.
-- ============================================================


-- Use a consistent database snapshot throughout verification.

\ir reconciliation_postings.sql

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;


-- ============================================================
-- SECTION 1: CUSTOMER BALANCE RECONSTRUCTION
-- ============================================================

-- Calculate the debit and credit totals for each
-- customer financial account.

WITH customer_ledger_balances AS (

    SELECT

        -- Retrieve the original customer account identifier.
        a.id AS account_id,

        -- Retrieve the account classification and currency.
        a.account_type,
        a.currency,

        -- Retrieve the operational balance.
        a.balance AS operational_balance,

        -- Retrieve the corresponding ledger identifier.
        la.id AS ledger_account_id,

        -- Calculate all debit postings for this account.
        COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'debit'
            ),

            0

        ) AS total_debits,

        -- Calculate all credit postings for this account.
        COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'credit'
            ),

            0

        ) AS total_credits

    FROM public.accounts AS a

    -- Locate the corresponding customer liability ledger.

    LEFT JOIN public.ledger_accounts AS la

        ON la.account_id = a.id

        AND la.currency = a.currency

        AND la.account_scope = 'customer'

        AND la.account_category = 'liability'

        AND la.normal_balance = 'credit'

    -- Retrieve all accounting postings for the ledger.

    LEFT JOIN pg_temp.fintrans_customer_postings AS lp

        ON lp.ledger_account_id = la.id

        AND lp.currency = a.currency

    -- Group postings by individual customer account.

    GROUP BY

        a.id,
        a.account_type,
        a.currency,
        a.balance,
        la.id

)


-- ============================================================
-- SECTION 2: COMPARE OPERATIONAL AND LEDGER BALANCES
-- ============================================================

SELECT

    account_type,

    currency,

    operational_balance,

    total_debits,

    total_credits,

    -- Calculate the balance of the liability account.

    total_credits - total_debits AS ledger_balance,

    -- Calculate the difference between both records.

    operational_balance -

        (total_credits - total_debits)

        AS discrepancy,

    -- Classify the reconciliation result.

    CASE

        WHEN ledger_account_id IS NULL

            THEN 'MISSING LEDGER'

        WHEN operational_balance =
            (total_credits - total_debits)

            THEN 'RECONCILED'

        ELSE 'MISMATCH'

    END AS reconciliation_status

FROM customer_ledger_balances

ORDER BY account_type, account_id;


-- ============================================================
-- SECTION 3: AUTOMATED INTEGRITY ASSERTION
-- ============================================================

DO $$

DECLARE

    -- Store the number of accounts with financial discrepancies.

    v_mismatch_count BIGINT;

    -- Store the total number of customer accounts.

    v_account_count BIGINT;

BEGIN

    -- Count all customer financial accounts.

    SELECT COUNT(*)

    INTO v_account_count

    FROM public.accounts;


    -- Independently identify missing ledgers
    -- and incorrect customer balances.

    SELECT COUNT(*)

    INTO v_mismatch_count

    FROM public.accounts AS a

    LEFT JOIN public.ledger_accounts AS la

        ON la.account_id = a.id

        AND la.currency = a.currency

        AND la.account_scope = 'customer'

        AND la.account_category = 'liability'

        AND la.normal_balance = 'credit'

    WHERE

        la.id IS NULL

        OR a.balance IS DISTINCT FROM (

            SELECT COALESCE(

                SUM(

                    CASE

                        WHEN lp.entry_type = 'credit'

                            THEN lp.amount

                        WHEN lp.entry_type = 'debit'

                            THEN -lp.amount

                    END

                ),

                0

            )

            FROM pg_temp.fintrans_customer_postings AS lp

            WHERE lp.ledger_account_id = la.id

            AND lp.currency = a.currency

        );


    -- Fail verification if any account is inconsistent.

    IF v_mismatch_count > 0 THEN

        RAISE EXCEPTION

            'RECONCILIATION FAILED: % customer accounts contain discrepancies.',

            v_mismatch_count

        USING ERRCODE = '23514';

    END IF;


    -- Report successful reconciliation.

    RAISE NOTICE

        'RECONCILIATION PASSED: All % customer accounts have matching balances.',

        v_account_count;

END;

$$;


-- Complete the read-only verification transaction.

COMMIT;


-- ============================================================
-- END OF CUSTOMER FINANCIAL RECONCILIATION
-- ============================================================
