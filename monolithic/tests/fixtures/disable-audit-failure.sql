-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Execute cleanup within one atomic transaction.
BEGIN;

-- Restrict cleanup to the isolated rollback database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: audit cleanup aborted';
    END IF;
END;
$$;

-- Remove the temporary audit failure trigger.
DROP TRIGGER IF EXISTS test_audit_rollback
ON public.audit_logs;

-- Remove the temporary audit failure function.
DROP FUNCTION IF EXISTS public.test_force_audit_failure();

-- Commit the cleanup operation.
COMMIT;
