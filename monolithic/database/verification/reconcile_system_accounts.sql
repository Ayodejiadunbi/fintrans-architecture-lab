
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: System Clearing Account Reconciliation
--
-- PURPOSE:
-- Compare simulated clearing asset balances against
-- historical deposits, withdrawals and customer liabilities.
--
-- SCOPE:
-- Current deposit, withdrawal and same-currency transfer model.
-- ============================================================


-- Ensure that all verification queries use the same snapshot.

\ir reconciliation_postings.sql

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;


-- Create a temporary query structure for reconciliation.

WITH clearing_balances AS (

    SELECT

        -- Retrieve the currency-specific clearing account.
        la.currency,

        la.account_code,

        -- Calculate total asset debits.

        COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'debit'
            ),

            0

        ) AS total_debits,

        -- Calculate total asset credits.

        COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'credit'
            ),

            0

        ) AS total_credits

    FROM public.ledger_accounts AS la

    -- Include clearing accounts without financial activity.

    LEFT JOIN public.ledger_postings AS lp

        ON lp.ledger_account_id = la.id

        AND lp.currency = la.currency

    WHERE la.account_scope = 'system'

    AND la.system_account_type = 'clearing'

    GROUP BY la.currency, la.account_code

),


-- Independently calculate net deposits from transactions.

transaction_balances AS (

    SELECT

        currency,

        SUM(

            CASE

                WHEN transaction_type = 'deposit'

                    THEN amount

                WHEN transaction_type = 'withdrawal'

                    THEN -amount

                ELSE 0

            END

        ) AS expected_clearing_balance

    FROM public.transactions

    WHERE status = 'completed'

    GROUP BY currency

),


-- Calculate total operational customer liabilities.

customer_balances AS (

    SELECT

        currency,

        SUM(a.balance - COALESCE(fx.delta, 0)) AS total_customer_balance

    FROM public.accounts a LEFT JOIN pg_temp.fintrans_fx_customer_deltas fx ON fx.account_id = a.id

    GROUP BY currency

)


-- Compare the three independent financial records.

SELECT

    c.currency,

    c.account_code,

    c.total_debits,

    c.total_credits,

    -- Asset balance equals debits minus credits.

    c.total_debits - c.total_credits

        AS clearing_balance,

    -- Net deposits calculated from transaction history.

    COALESCE(t.expected_clearing_balance, 0)

        AS transaction_balance,

    -- Total money owed to customers in this currency.

    COALESCE(a.total_customer_balance, 0)

        AS customer_liabilities,

    -- Compare clearing assets against customer liabilities.

    (c.total_debits - c.total_credits)

        - COALESCE(a.total_customer_balance, 0)

        AS discrepancy,

    -- Verify agreement between all three financial records.

    CASE

        WHEN (c.total_debits - c.total_credits)

            = COALESCE(t.expected_clearing_balance, 0)

        AND (c.total_debits - c.total_credits)

            = COALESCE(a.total_customer_balance, 0)

        THEN 'RECONCILED'

        ELSE 'MISMATCH'

    END AS reconciliation_status

FROM clearing_balances AS c

LEFT JOIN transaction_balances AS t

    ON t.currency = c.currency

LEFT JOIN customer_balances AS a

    ON a.currency = c.currency

ORDER BY c.currency;


-- Complete the read-only verification transaction.

COMMIT;


-- ============================================================
-- END OF SYSTEM CLEARING ACCOUNT RECONCILIATION
-- ============================================================
