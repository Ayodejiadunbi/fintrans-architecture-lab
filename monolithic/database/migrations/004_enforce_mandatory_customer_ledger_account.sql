
-- PURPOSE:
-- Prevent customer bank accounts from existing without
-- corresponding financial ledger accounts.
-- ============================================================


-- Prevent concurrent account changes while installing
-- and validating the new database constraint.

LOCK TABLE public.accounts, public.ledger_accounts
IN SHARE ROW EXCLUSIVE MODE;


-- Validate all existing customer accounts before
-- installing the new constraint.

DO $$
BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.accounts AS a
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.ledger_accounts AS la
            WHERE la.account_id = a.id
              AND la.currency = a.currency
              AND la.account_scope = 'customer'
              AND la.account_category = 'liability'
              AND la.normal_balance = 'credit'
              AND la.system_account_type IS NULL
        )
    ) THEN

        RAISE EXCEPTION
            'Existing customer account has no valid ledger account.'
            USING ERRCODE = '23514';

    END IF;

END;
$$;


-- Create a function that verifies the corresponding
-- ledger account exists for each new bank account.

CREATE FUNCTION public.validate_customer_ledger_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN

    -- Check that the ledger account belongs to the
    -- newly created customer account and currency.

    IF NOT EXISTS (
        SELECT 1
        FROM public.ledger_accounts AS la
        WHERE la.account_id = NEW.id
          AND la.currency = NEW.currency
          AND la.account_scope = 'customer'
          AND la.account_category = 'liability'
          AND la.normal_balance = 'credit'
          AND la.system_account_type IS NULL
    ) THEN

        -- Reject the transaction if its required
        -- customer ledger account does not exist.

        RAISE EXCEPTION
            'Customer account % requires a valid liability ledger account.',
            NEW.id
            USING ERRCODE = '23514';

    END IF;

    -- Return the account record after successful validation.

    RETURN NEW;

END;
$$;


-- Remove unrestricted public function execution.

REVOKE ALL
ON FUNCTION public.validate_customer_ledger_account()
FROM PUBLIC;


-- Allow the application role to execute validation.

GRANT EXECUTE
ON FUNCTION public.validate_customer_ledger_account()
TO fintrans_app;


-- Create a deferred constraint trigger.
--
-- Deferred validation allows the application to create
-- the bank account first and its ledger account second,
-- within the same database transaction.
--
-- Both records must exist before COMMIT succeeds.

CREATE CONSTRAINT TRIGGER enforce_mandatory_customer_ledger
AFTER INSERT ON public.accounts
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.validate_customer_ledger_account();
