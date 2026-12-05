-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Execute the fixture installation atomically.
BEGIN;

-- Restrict fault injection to the isolated rollback database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: audit fault injection aborted';
    END IF;
END;
$$;

-- Create a function that deliberately rejects selected audit records.
CREATE FUNCTION public.test_force_audit_failure()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    -- Identify reversal audit records marked for failure testing.
    IF NEW.action = 'TRANSACTION_REVERSAL'
       AND NEW.details->>'reason' = 'FINTRANS_AUDIT_ROLLBACK_TEST'
    THEN
        -- Simulate an unexpected audit logging failure.
        RAISE EXCEPTION 'Simulated reversal audit failure'
            USING ERRCODE = 'P0001';
    END IF;

    -- Allow all ordinary audit records to proceed normally.
    RETURN NEW;
END;
$$;

-- Execute the failure function before inserting an audit record.
CREATE TRIGGER test_audit_rollback
BEFORE INSERT ON public.audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.test_force_audit_failure();

-- Save the fault-injection configuration.
COMMIT;
