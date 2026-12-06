-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Begin an atomic database transaction.
BEGIN;

-- Prevent cleanup against unintended databases.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: cleanup aborted';
    END IF;
END;
$$;

-- Remove the notification failure trigger.
DROP TRIGGER IF EXISTS test_notification_rollback
ON public.notifications;

-- Remove the associated fault-injection function.
DROP FUNCTION IF EXISTS
public.test_force_notification_failure();

-- Commit the cleanup operation.
COMMIT;
