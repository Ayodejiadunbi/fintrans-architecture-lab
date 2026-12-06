-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Execute cleanup as an atomic database transaction.
BEGIN;

-- Restrict cleanup to the isolated rollback database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: cleanup aborted';
    END IF;
END;
$$;

-- Remove the temporary account ledger failure trigger.
DROP TRIGGER IF EXISTS test_account_ledger_rollback
ON public.ledger_accounts;

-- Remove the temporary fault-injection function.
DROP FUNCTION IF EXISTS
    public.test_force_account_ledger_failure();

-- Save the cleanup changes permanently.
COMMIT;
