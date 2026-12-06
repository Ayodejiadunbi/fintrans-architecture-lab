-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Execute the fixture setup as one atomic transaction.
BEGIN;

-- Prevent fault injection against any other database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: fault injection aborted';
    END IF;
END;
$$;

-- Create a function that simulates notification insertion failure.
CREATE FUNCTION public.test_force_notification_failure()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    -- Identify financial transactions marked for notification testing.
    IF EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.id = NEW.transaction_id
          AND (
              -- Simulate failure during an ordinary transaction.
              t.description = 'FINTRANS_NOTIFICATION_ROLLBACK_TEST'

              OR

              -- Simulate failure during a marked reversal.
              EXISTS (
                  SELECT 1
                  FROM public.transactions original
                  WHERE original.id = t.reversal_of_transaction_id
                    AND original.description =
                        'FINTRANS_NOTIFICATION_REVERSAL_TEST'
              )
          )
    ) AND NEW.message LIKE '%was credited to your account.' THEN

        -- Reject the credit notification to simulate a database failure.
        RAISE EXCEPTION 'Simulated financial notification failure'
            USING ERRCODE = 'P0001';
    END IF;

    -- Allow all other notifications to be inserted normally.
    RETURN NEW;
END;
$$;

-- Execute the failure function before inserting a notification.
CREATE TRIGGER test_notification_rollback
BEFORE INSERT ON public.notifications
FOR EACH ROW
EXECUTE FUNCTION public.test_force_notification_failure();

-- Commit the fault-injection configuration.
COMMIT;
