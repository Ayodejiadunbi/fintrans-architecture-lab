-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Execute the setup as one atomic database transaction.
BEGIN;

-- Prevent fault injection against any other database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: fault injection aborted';
    END IF;
END;
$$;

-- Create a function that deliberately rejects selected ledger postings.
CREATE FUNCTION public.test_force_ledger_failure()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- Identify transactions explicitly marked for rollback testing.
    IF EXISTS (
        SELECT 1
        FROM public.ledger_journals j
        JOIN public.transactions t
            ON t.id = j.transaction_id
        WHERE j.id = NEW.journal_id
          AND (
              -- Simulate failure during an ordinary transaction.
              t.description = 'FINTRANS_ROLLBACK_TEST'

              OR

              -- Simulate failure during a marked transaction reversal.
              EXISTS (
                  SELECT 1
                  FROM public.transactions original
                  WHERE original.id = t.reversal_of_transaction_id
                    AND original.description =
                        'FINTRANS_REVERSAL_ROLLBACK_TEST'
              )
          )
    ) THEN
        -- Simulate an unexpected financial ledger failure.
        RAISE EXCEPTION 'Simulated ledger posting failure'
            USING ERRCODE = 'P0001';
    END IF;

    -- Allow ordinary financial transactions to continue normally.
    RETURN NEW;
END;
$$;

-- Execute the failure function before inserting a ledger posting.
CREATE TRIGGER test_ledger_rollback
BEFORE INSERT ON public.ledger_postings
FOR EACH ROW
EXECUTE FUNCTION public.test_force_ledger_failure();

-- Save the fault-injection configuration.
COMMIT;
