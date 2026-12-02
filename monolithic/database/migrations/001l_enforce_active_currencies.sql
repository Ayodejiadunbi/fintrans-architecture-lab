
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001l
-- MODULE: Active-Currency Enforcement
--
-- PURPOSE:
-- Prevent new customer accounts and financial transactions
-- from being created using inactive currencies.
--
-- Preserve historical records and allow previously accepted
-- financial transactions to complete.
-- ============================================================


-- ============================================================
-- SECTION 1: REUSABLE ACTIVE-CURRENCY VALIDATOR
-- ============================================================

-- Create a reusable function that checks whether a currency
-- exists and is currently available for new operations.

CREATE OR REPLACE FUNCTION public.validate_active_currency(
    p_currency CHAR(3)
)

RETURNS VOID
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

DECLARE

    -- Store the activation status of the requested currency.
    v_is_active BOOLEAN;

BEGIN

    -- Reject missing currency codes.

    IF p_currency IS NULL THEN

        RAISE EXCEPTION
            'Currency must be provided.'
        USING ERRCODE = '23514';

    END IF;


    -- Retrieve the currency activation status.
    --
    -- FOR SHARE prevents concurrent changes to this currency
    -- record until the current database transaction finishes.

    SELECT is_active

    INTO v_is_active

    FROM public.currencies

    WHERE code = p_currency

    FOR SHARE;


    -- Reject currencies that do not exist.

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Unsupported currency: %.',
            p_currency
        USING ERRCODE = '23514';

    END IF;


    -- Reject currencies that have been deactivated.

    IF v_is_active IS NOT TRUE THEN

        RAISE EXCEPTION
            'Currency % is currently inactive.',
            p_currency
        USING ERRCODE = '23514';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 2: CUSTOMER ACCOUNT VALIDATION
-- ============================================================

-- Create a trigger function that checks currency availability
-- before a new customer account is opened.

CREATE OR REPLACE FUNCTION public.check_new_account_currency()

RETURNS TRIGGER
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

BEGIN

    -- Validate the currency of the proposed account.

    PERFORM public.validate_active_currency(
        NEW.currency
    );

    -- Return the validated account record.

    RETURN NEW;

END;

$$;


-- Register the trigger for new customer accounts only.
--
-- Existing accounts must remain available for historical
-- reporting and financial reconciliation.

CREATE TRIGGER enforce_active_account_currency

BEFORE INSERT

ON public.accounts

FOR EACH ROW

EXECUTE FUNCTION public.check_new_account_currency();


-- ============================================================
-- SECTION 3: FINANCIAL TRANSACTION VALIDATION
-- ============================================================

-- Create a trigger function that checks currency availability
-- before accepting a new financial transaction.

CREATE OR REPLACE FUNCTION public.check_new_transaction_currency()

RETURNS TRIGGER
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

BEGIN

    -- Validate the currency of the proposed transaction.

    PERFORM public.validate_active_currency(
        NEW.currency
    );

    -- Return the validated transaction record.

    RETURN NEW;

END;

$$;


-- Register the trigger for new transactions.
--
-- Existing transactions are not revalidated when their
-- status changes from pending to completed.

CREATE TRIGGER enforce_active_transaction_currency

BEFORE INSERT

ON public.transactions

FOR EACH ROW

EXECUTE FUNCTION public.check_new_transaction_currency();


-- ============================================================
-- SECTION 4: PROTECT TRANSACTION CURRENCY
-- ============================================================

-- Prevent an existing transaction from being reassigned
-- to another currency after its initial creation.

CREATE OR REPLACE FUNCTION public.protect_transaction_currency()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- Compare the original and proposed currency codes.

    IF NEW.currency IS DISTINCT FROM OLD.currency THEN

        RAISE EXCEPTION
            'Transaction currency cannot be changed after creation.'
        USING ERRCODE = '23514';

    END IF;

    -- Permit updates that do not change the currency.

    RETURN NEW;

END;

$$;


-- Register the transaction currency protection trigger.

CREATE TRIGGER enforce_transaction_currency_immutability

BEFORE UPDATE OF currency

ON public.transactions

FOR EACH ROW

EXECUTE FUNCTION public.protect_transaction_currency();


-- ============================================================
-- SECTION 5: DATABASE DOCUMENTATION
-- ============================================================

-- Document the reusable currency availability validator.

COMMENT ON FUNCTION
public.validate_active_currency(CHARACTER)

IS

'Validates that a currency exists and is active before accepting new financial operations.';


-- Document the transaction currency protection function.

COMMENT ON FUNCTION
public.protect_transaction_currency()

IS

'Prevents changes to the currency of an existing financial transaction.';
