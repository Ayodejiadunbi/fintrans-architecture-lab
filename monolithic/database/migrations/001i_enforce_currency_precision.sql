


-- PURPOSE:
-- Validate financial amounts using the decimal precision
-- defined in the central currency reference table.
-- ============================================================


-- ============================================================
-- SECTION 1: REUSABLE CURRENCY PRECISION VALIDATOR
-- ============================================================

-- Create a reusable function that accepts a monetary
-- amount and its associated currency code.

CREATE OR REPLACE FUNCTION public.validate_currency_precision(

    p_amount NUMERIC,

    p_currency CHAR(3)

)

RETURNS VOID
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

DECLARE

    -- Store the permitted number of decimal places.
    v_decimal_places SMALLINT;

BEGIN

    -- Reject missing monetary values or currency codes.
    IF p_amount IS NULL OR p_currency IS NULL THEN

        RAISE EXCEPTION
            'Amount and currency must be provided.'

        USING ERRCODE = '23514';

    END IF;


    -- Reject special numeric values that do not
    -- represent valid financial amounts.
    IF p_amount IN (
        'NaN'::NUMERIC,
        'Infinity'::NUMERIC,
        '-Infinity'::NUMERIC
    ) THEN

        RAISE EXCEPTION
            'Invalid financial numeric value.'

        USING ERRCODE = '23514';

    END IF;


    -- Retrieve the permitted precision from the
    -- central currency reference table.

    SELECT decimal_places

    INTO v_decimal_places

    FROM public.currencies

    WHERE code = p_currency;


    -- Reject currencies that are not registered.

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Unsupported currency: %.',
            p_currency

        USING ERRCODE = '23514';

    END IF;


    -- Compare the original amount with its truncated value.
    --
    -- If these values differ, the amount contains more
    -- fractional precision than the currency permits.
    --
    -- This rejects invalid precision instead of
    -- silently rounding the financial amount.

    IF p_amount <> TRUNC(
        p_amount,
        v_decimal_places
    ) THEN

        RAISE EXCEPTION
            'Amount % exceeds the permitted % decimal places for currency %.',
            p_amount,
            v_decimal_places,
            p_currency

        USING ERRCODE = '23514';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 2: CUSTOMER BALANCE VALIDATION
-- ============================================================

-- Create a trigger function that validates customer
-- account balances using their associated currencies.

CREATE OR REPLACE FUNCTION public.check_account_precision()

RETURNS TRIGGER
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

BEGIN

    -- Validate the proposed customer account balance.

    PERFORM public.validate_currency_precision(
        NEW.balance,
        NEW.currency
    );

    -- Return the validated account record.

    RETURN NEW;

END;

$$;


-- Register the account balance validation trigger.

CREATE TRIGGER enforce_account_currency_precision

BEFORE INSERT OR UPDATE OF balance, currency

ON public.accounts

FOR EACH ROW

EXECUTE FUNCTION public.check_account_precision();


-- ============================================================
-- SECTION 3: TRANSACTION AND POSTING VALIDATION
-- ============================================================

-- Both transactions and ledger postings contain
-- an amount column and a currency column.
--
-- Therefore, they can share one trigger function.

CREATE OR REPLACE FUNCTION public.check_amount_precision()

RETURNS TRIGGER
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

BEGIN

    -- Validate the financial amount against
    -- its currency's permitted decimal precision.

    PERFORM public.validate_currency_precision(
        NEW.amount,
        NEW.currency
    );

    -- Return the validated financial record.

    RETURN NEW;

END;

$$;


-- Register precision validation for transactions.

CREATE TRIGGER enforce_transaction_currency_precision

BEFORE INSERT OR UPDATE OF amount, currency

ON public.transactions

FOR EACH ROW

EXECUTE FUNCTION public.check_amount_precision();


-- Register precision validation for ledger postings.

CREATE TRIGGER enforce_posting_currency_precision

BEFORE INSERT

ON public.ledger_postings

FOR EACH ROW

EXECUTE FUNCTION public.check_amount_precision();


-- ============================================================
-- SECTION 4: PROTECT CURRENCY PRECISION DEFINITIONS
-- ============================================================

-- Prevent changes to currency codes or decimal precision.
--
-- Changing these definitions could invalidate
-- previously recorded financial amounts.

CREATE OR REPLACE FUNCTION public.protect_currency_definition()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- Reject changes to fundamental currency definitions.

    IF NEW.code IS DISTINCT FROM OLD.code

       OR NEW.decimal_places IS DISTINCT FROM OLD.decimal_places

    THEN

        RAISE EXCEPTION
            'Currency code and decimal precision are immutable.'

        USING ERRCODE = '55000';

    END IF;


    -- Allow changes to non-fundamental metadata,
    -- including the currency activation status.

    RETURN NEW;

END;

$$;


-- Register the currency definition protection trigger.

CREATE TRIGGER enforce_currency_definition_immutability

BEFORE UPDATE

ON public.currencies

FOR EACH ROW

EXECUTE FUNCTION public.protect_currency_definition();


-- ============================================================
-- SECTION 5: VALIDATE EXISTING FINANCIAL RECORDS
-- ============================================================

-- Newly created triggers do not automatically validate
-- records that already existed before their creation.
--
-- Explicitly validate all existing monetary records.

DO $$

DECLARE

    -- Store each financial record during validation.
    v_record RECORD;

BEGIN

    -- Validate all existing customer account balances.

    FOR v_record IN

        SELECT balance, currency
        FROM public.accounts

    LOOP

        PERFORM public.validate_currency_precision(
            v_record.balance,
            v_record.currency
        );

    END LOOP;


    -- Validate all existing financial transactions.

    FOR v_record IN

        SELECT amount, currency
        FROM public.transactions

    LOOP

        PERFORM public.validate_currency_precision(
            v_record.amount,
            v_record.currency
        );

    END LOOP;


    -- Validate any existing ledger postings.

    FOR v_record IN

        SELECT amount, currency
        FROM public.ledger_postings

    LOOP

        PERFORM public.validate_currency_precision(
            v_record.amount,
            v_record.currency
        );

    END LOOP;


    -- Display a successful validation message.

    RAISE NOTICE
        'Existing financial records passed currency precision validation.';

END;

$$;


-- ============================================================
-- END OF CURRENCY PRECISION MIGRATION
-- ============================================================
