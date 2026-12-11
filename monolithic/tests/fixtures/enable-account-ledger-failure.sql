-- Stop execution immediately if any SQL statement fails.
\set ON_ERROR_STOP on

-- Execute fixture installation as an atomic transaction.
BEGIN;

-- Restrict fault injection to the isolated rollback database.
DO $$
BEGIN
    IF current_database() <> 'fintrans_rollback_test' THEN
        RAISE EXCEPTION 'Unsafe database: fault injection aborted';
    END IF;
END;
$$;

-- Create a function that simulates customer ledger creation failure.
CREATE FUNCTION public.test_force_account_ledger_failure()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
    -- Reject ZMW ledger creation only for the marked test customer.
    IF NEW.account_scope = 'customer'
       AND NEW.currency = 'ZMW'
       AND EXISTS (
           SELECT 1 FROM public.accounts AS a
           JOIN public.users AS u ON u.id = a.user_id
           WHERE a.id = NEW.account_id
             AND u.email LIKE 'test-account-ledger-%@example.com'
             AND u.full_name = 'FinTrans Integration Test Customer'
       ) THEN

        -- Simulate an unexpected database failure.
        RAISE EXCEPTION 'Simulated customer ledger creation failure'
            USING ERRCODE = 'P0001';
    END IF;

    -- Allow all other ledger creation requests.
    RETURN NEW;
END;
$$;

-- Execute the failure function before inserting a ledger account.
CREATE TRIGGER test_account_ledger_rollback
BEFORE INSERT ON public.ledger_accounts
FOR EACH ROW
EXECUTE FUNCTION public.test_force_account_ledger_failure();

-- Save the fault-injection configuration.
COMMIT;
