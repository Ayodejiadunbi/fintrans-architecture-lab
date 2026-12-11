\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised security audit migration'; END IF;
END;
$guard$;

CREATE FUNCTION public.audit_security_factor_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $audit$
BEGIN
    IF NEW.totp_enabled AND (TG_OP = 'INSERT' OR NOT OLD.totp_enabled) THEN
        INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
        VALUES (NEW.user_id,'AUTHENTICATOR_ACTIVATED','user',NEW.user_id,'success');
    END IF;

    IF NEW.pin_hash IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.pin_hash IS DISTINCT FROM OLD.pin_hash) THEN
        INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
        VALUES (NEW.user_id,'TRANSACTION_PIN_CONFIGURED','user',NEW.user_id,'success');
    END IF;
    RETURN NEW;
END;
$audit$;
REVOKE ALL ON FUNCTION public.audit_security_factor_change() FROM PUBLIC, fintrans_app;
CREATE TRIGGER audit_security_factor_change
AFTER INSERT OR UPDATE OF totp_enabled, pin_hash ON public.user_auth_factors
FOR EACH ROW EXECUTE FUNCTION public.audit_security_factor_change();

CREATE OR REPLACE FUNCTION public.revoke_auth_session(p_user UUID,p_session UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $revoke$
BEGIN
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp()
    WHERE id = p_session AND user_id = p_user AND revoked_at IS NULL;
    IF FOUND THEN
        INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
        VALUES (p_user,'AUTH_SESSION_LOGOUT','auth_session',p_session,'success');
    END IF;
END;
$revoke$;

COMMIT;
