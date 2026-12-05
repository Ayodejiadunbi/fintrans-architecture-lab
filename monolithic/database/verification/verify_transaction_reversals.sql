-- PROJECT: FinTrans Architecture Lab
-- MODULE: Transaction Reversal Integrity Verification

-- Stop execution immediately if an assertion fails.
\set ON_ERROR_STOP on

-- Use a consistent database snapshot without modifying records.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $$
DECLARE
    -- Store the number of completed reversals.
    v_reversal_count INTEGER;

BEGIN
    -- Restrict execution to approved testing databases.
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_005_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unsafe database: verification aborted';
    END IF;

    -- Count completed reversal transactions.
    SELECT COUNT(*)
    INTO v_reversal_count
    FROM public.transactions
    WHERE reversal_of_transaction_id IS NOT NULL
      AND status = 'completed';

    -- ASSERTION 1: Original transaction integrity.
    -- Require a completed original that is not itself a reversal.
    IF EXISTS (
        SELECT 1
        FROM public.transactions r
        LEFT JOIN public.transactions o
            ON o.id = r.reversal_of_transaction_id
        WHERE r.reversal_of_transaction_id IS NOT NULL
          AND (
              o.id IS NULL
              OR o.status <> 'completed'
              OR o.reversal_of_transaction_id IS NOT NULL
          )
    ) THEN
        RAISE EXCEPTION 'Invalid original reversal relationship';
    END IF;

    RAISE NOTICE 'ASSERTION 1 PASSED: Original transaction integrity';

    -- ASSERTION 2: Reversal uniqueness.
    -- Prevent multiple active reversals of one transaction.
    IF EXISTS (
        SELECT reversal_of_transaction_id
        FROM public.transactions
        WHERE reversal_of_transaction_id IS NOT NULL
          AND status IN ('pending', 'completed')
        GROUP BY reversal_of_transaction_id
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate financial reversal detected';
    END IF;

    RAISE NOTICE 'ASSERTION 2 PASSED: Reversal uniqueness';

    -- ASSERTION 3: Monetary integrity.
    -- Require matching amounts and currencies.
    IF EXISTS (
        SELECT 1
        FROM public.transactions r
        JOIN public.transactions o
            ON o.id = r.reversal_of_transaction_id
        WHERE r.amount IS DISTINCT FROM o.amount
           OR r.currency IS DISTINCT FROM o.currency
    ) THEN
        RAISE EXCEPTION 'Reversal amount or currency mismatch';
    END IF;

    RAISE NOTICE 'ASSERTION 3 PASSED: Monetary integrity';

    -- ASSERTION 4: Transaction type integrity.
    -- Require the correct compensating transaction type.
    IF EXISTS (
        SELECT 1
        FROM public.transactions r
        JOIN public.transactions o
            ON o.id = r.reversal_of_transaction_id
        WHERE r.transaction_type IS DISTINCT FROM
            (CASE o.transaction_type
                WHEN 'deposit' THEN 'withdrawal'
                WHEN 'withdrawal' THEN 'deposit'
                WHEN 'transfer' THEN 'transfer'
            END)
    ) THEN
        RAISE EXCEPTION 'Incorrect reversal transaction type';
    END IF;

    RAISE NOTICE 'ASSERTION 4 PASSED: Transaction type integrity';

    -- ASSERTION 5: Account direction integrity.
    -- Require funds to move in the opposite direction.
    IF EXISTS (
        SELECT 1
        FROM public.transactions r
        JOIN public.transactions o
            ON o.id = r.reversal_of_transaction_id
        WHERE r.source_account_id
                  IS DISTINCT FROM o.destination_account_id
           OR r.destination_account_id
                  IS DISTINCT FROM o.source_account_id
    ) THEN
        RAISE EXCEPTION 'Incorrect reversal account direction';
    END IF;

    RAISE NOTICE 'ASSERTION 5 PASSED: Account direction integrity';

    -- ASSERTION 6: Accounting compensation.
    -- Require two postings that compensate the original postings.
    IF EXISTS (
        SELECT 1
        FROM public.transactions r
        WHERE r.reversal_of_transaction_id IS NOT NULL
          AND r.status = 'completed'
          AND (
              SELECT COUNT(*)
              FROM public.ledger_journals oj
              JOIN public.ledger_postings op
                  ON op.journal_id = oj.id
              JOIN public.ledger_postings rp
                  ON rp.ledger_account_id = op.ledger_account_id
                 AND rp.amount = op.amount
                 AND rp.currency = op.currency
                 AND rp.entry_type <> op.entry_type
              JOIN public.ledger_journals rj
                  ON rj.id = rp.journal_id
              WHERE oj.transaction_id = r.reversal_of_transaction_id
                AND rj.transaction_id = r.id
          ) <> 2
    ) THEN
        RAISE EXCEPTION 'Incomplete reversal accounting compensation';
    END IF;

    RAISE NOTICE 'ASSERTION 6 PASSED: Accounting compensation';

    -- ASSERTION 7: Audit accountability.
    -- Require exactly one successful reversal audit record.
    IF EXISTS (
        SELECT 1
        FROM public.transactions r
        WHERE r.reversal_of_transaction_id IS NOT NULL
          AND r.status = 'completed'
          AND (
              SELECT COUNT(*)
              FROM public.audit_logs a
              WHERE a.resource_id = r.id
                AND a.resource_type = 'transaction'
                AND a.action = 'TRANSACTION_REVERSAL'
                AND a.status = 'success'
          ) <> 1
    ) OR EXISTS (
        SELECT 1
        FROM public.transactions r
        JOIN public.audit_logs a
            ON a.resource_id = r.id
        WHERE r.reversal_of_transaction_id IS NOT NULL
          AND r.status = 'completed'
          AND a.resource_type = 'transaction'
          AND a.action = 'TRANSACTION_REVERSAL'
          AND a.status = 'success'
          AND (
              a.user_id IS NULL
              OR a.details->>'original_transaction_id'
                 IS DISTINCT FROM r.reversal_of_transaction_id::TEXT
              OR LENGTH(
                  TRIM(COALESCE(a.details->>'reason', ''))
              ) NOT BETWEEN 10 AND 255
          )
    ) THEN
        RAISE EXCEPTION 'Missing, duplicate or invalid reversal audit record';
    END IF;

    RAISE NOTICE 'ASSERTION 7 PASSED: Audit accountability';

    -- Display the final verification results.
    RAISE NOTICE 'Completed reversals examined: %', v_reversal_count;
    RAISE NOTICE 'REVERSAL VERIFICATION PASSED: 7 OF 7 ASSERTIONS';

END;
$$;

-- Close the read-only verification transaction.
COMMIT;
