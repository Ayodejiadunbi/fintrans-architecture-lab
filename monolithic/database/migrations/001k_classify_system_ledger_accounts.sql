
--
--
-- PURPOSE:
-- Support multiple system ledger account types per currency
-- while preventing duplicate classifications and unauthorised
-- creation of system ledger accounts.
-- ============================================================


-- ============================================================
-- SECTION 1: VERIFY MIGRATION PRECONDITIONS
-- ============================================================

-- This migration assumes that no ledger accounts have
-- been created yet.
--
-- Stop the migration if existing records require classification.

DO $$

BEGIN

    IF EXISTS (
        SELECT 1
        FROM public.ledger_accounts
    ) THEN

        RAISE EXCEPTION
            'Existing ledger accounts require classification before migration.';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 2: ADD SYSTEM ACCOUNT CLASSIFICATION
-- ============================================================

-- Introduce a column identifying the financial responsibility
-- of each system ledger account.
--
-- Customer ledger accounts will retain a NULL value.

ALTER TABLE public.ledger_accounts

ADD COLUMN system_account_type VARCHAR(30);


-- ============================================================
-- SECTION 3: VALIDATE SYSTEM ACCOUNT CLASSIFICATIONS
-- ============================================================

-- Ensure that:
--
-- 1. Customer accounts have no system account classification.
-- 2. System accounts have a recognised classification.
-- 3. System accounts cannot have a missing classification.

ALTER TABLE public.ledger_accounts

ADD CONSTRAINT valid_system_account_classification

CHECK (

    (
        account_scope = 'customer'

        AND system_account_type IS NULL
    )

    OR

    (
        account_scope = 'system'

        AND system_account_type IS NOT NULL

        AND system_account_type IN (
            'clearing',
            'fx',
            'settlement'
        )
    )

);


-- ============================================================
-- SECTION 4: ENFORCE SYSTEM ACCOUNT NAMING CONVENTION
-- ============================================================

-- Ensure system account codes correspond to their
-- classification and currency.
--
-- Examples:
--
-- SYSTEM_CLEARING_GBP
-- SYSTEM_FX_USD
-- SYSTEM_SETTLEMENT_NGN
--
-- This prevents inconsistent system account identifiers.

ALTER TABLE public.ledger_accounts

ADD CONSTRAINT valid_system_account_code

CHECK (

    account_scope <> 'system'

    OR

    account_code =

        'SYSTEM_' ||

        UPPER(system_account_type) ||

        '_' ||

        TRIM(currency)

);


-- ============================================================
-- SECTION 5: REPLACE THE RESTRICTIVE UNIQUE INDEX
-- ============================================================

-- Remove the original index that permits only
-- one system ledger account per currency.

DROP INDEX public.idx_unique_system_ledger_currency;


-- Create a composite partial unique index.
--
-- This permits multiple system account types per currency,
-- but prevents duplicate accounts of the same type.
--
-- Customer ledger accounts are excluded from this index.

CREATE UNIQUE INDEX idx_unique_system_ledger_type_currency

ON public.ledger_accounts (
    currency,
    system_account_type
)

WHERE account_scope = 'system';


-- ============================================================
-- SECTION 6: PROTECT SYSTEM ACCOUNT CREATION
-- ============================================================

-- Create a trigger function that prevents the ordinary
-- application database role from creating system accounts.
--
-- System accounts must be provisioned through authorised
-- database administration or controlled migrations.

CREATE OR REPLACE FUNCTION public.protect_system_account_creation()

RETURNS TRIGGER

LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

BEGIN

    -- Check whether the proposed record is a system account.

    IF NEW.account_scope = 'system' THEN

        -- Reject creation by the application database role
        -- or a role that inherits its membership.

        IF pg_has_role(
            CURRENT_USER,
            'fintrans_app',
            'MEMBER'
        ) THEN

            RAISE EXCEPTION
                'Application role cannot create system ledger accounts.'

            USING ERRCODE = '42501';

        END IF;

    END IF;


    -- Permit authorised system account creation and
    -- ordinary customer ledger account creation.

    RETURN NEW;

END;

$$;


-- Register the security trigger so that it executes
-- before a new ledger account is inserted.

CREATE TRIGGER enforce_system_account_creation_security

BEFORE INSERT

ON public.ledger_accounts

FOR EACH ROW

EXECUTE FUNCTION public.protect_system_account_creation();


-- ============================================================
-- SECTION 7: DATABASE DOCUMENTATION
-- ============================================================

-- Document the purpose of the new classification column.

COMMENT ON COLUMN
public.ledger_accounts.system_account_type

IS

'Identifies the financial responsibility of a system ledger account. Customer ledger accounts must have a NULL classification.';


-- Document the composite uniqueness index.

COMMENT ON INDEX
public.idx_unique_system_ledger_type_currency

IS

'Permits one system ledger account per classification and currency.';


-- Document the system account security function.

COMMENT ON FUNCTION
public.protect_system_account_creation()

IS

'Prevents the ordinary application role from creating system ledger accounts.';


-- ============================================================
-- END OF MIGRATION 001k
-- ============================================================
