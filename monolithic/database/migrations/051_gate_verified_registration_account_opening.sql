\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.accounts'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised account-opening migration'; END IF;
END;
$guard$;

CREATE FUNCTION public.guard_registered_customer_account_opening()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $account$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.registered_personal_profiles WHERE user_id=NEW.user_id) THEN
        RETURN NEW;
    END IF;

    PERFORM 1 FROM public.customer_regulatory_profiles WHERE user_id=NEW.user_id FOR SHARE;
    IF NOT public.is_customer_service_eligible(NEW.user_id,'ACCOUNT_OPENING')
       OR NOT EXISTS (SELECT 1 FROM public.user_auth_factors
            WHERE user_id=NEW.user_id AND totp_enabled AND pin_hash IS NOT NULL)
    THEN RAISE EXCEPTION 'Customer account opening is restricted' USING ERRCODE='RA001'; END IF;
    RETURN NEW;
END;
$account$;

REVOKE ALL ON FUNCTION public.guard_registered_customer_account_opening() FROM PUBLIC,fintrans_app;
CREATE TRIGGER require_registered_customer_eligibility BEFORE INSERT ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.guard_registered_customer_account_opening();
COMMIT;
