
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001ma
-- PURPOSE: Correct system ledger account authorisation.
-- ============================================================

-- Replace the faulty security function while preserving
-- the existing database trigger.

CREATE OR REPLACE FUNCTION
public.protect_system_account_creation()

RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER

SET search_path = pg_catalog, public, pg_temp

AS $$

DECLARE

    -- Store the authorised ledger table owner's role.
    v_table_owner NAME;

BEGIN

    -- Customer ledger accounts do not require
    -- system-level provisioning authority.

    IF NEW.account_scope <> 'system' THEN
        RETURN NEW;
    END IF;

    -- Retrieve the ledger table owner from
    -- PostgreSQL's internal system catalogue.

    SELECT pg_get_userbyid(relowner)
    INTO STRICT v_table_owner
    FROM pg_class
    WHERE oid = 'public.ledger_accounts'::regclass;

    -- Prevent the ordinary application role
    -- from creating system ledger accounts.

    IF CURRENT_USER = 'fintrans_app' THEN

        RAISE EXCEPTION
            'Application role cannot create system ledger accounts.'
        USING ERRCODE = '42501';

    END IF;

    -- Restrict system account creation to the
    -- authorised ledger table owner.

    IF CURRENT_USER <> v_table_owner THEN

        RAISE EXCEPTION
            'Only the authorised ledger table owner can create system accounts.'
        USING ERRCODE = '42501';

    END IF;

    -- Return the validated record and permit insertion.

    RETURN NEW;

END;

$$;

-- Document the corrected security policy.

COMMENT ON FUNCTION public.protect_system_account_creation()
IS 'Restricts system ledger account creation to the authorised table owner and rejects the application role.';

-- END OF MIGRATION 001ma
