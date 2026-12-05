-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Start an atomic database transaction.
BEGIN;

-- Ensure cleanup only runs against the isolated rollback database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: cleanup aborted';
    END IF;
END;
$$;

-- Remove the trigger responsible for simulated ledger failures.
DROP TRIGGER IF EXISTS test_ledger_rollback
ON public.ledger_postings;

-- Remove the temporary fault-injection function.
DROP FUNCTION IF EXISTS public.test_force_ledger_failure();

-- Permanently save the cleanup changes.
COMMIT;
