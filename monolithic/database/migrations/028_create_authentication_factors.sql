\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((
           SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass
       )) THEN RAISE EXCEPTION 'Unauthorised authentication factor migration'; END IF;
END;
$guard$;

CREATE TABLE public.user_auth_factors (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    encrypted_totp TEXT,
    totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    last_totp_counter BIGINT,
    pin_hash TEXT,
    CHECK (NOT totp_enabled OR (encrypted_totp IS NOT NULL AND last_totp_counter IS NOT NULL))
);

CREATE FUNCTION public.read_auth_factors(p_user UUID)
RETURNS TABLE (encrypted_totp TEXT,totp_enabled BOOLEAN,pin_hash TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $read$
    SELECT f.encrypted_totp, f.totp_enabled, f.pin_hash FROM public.user_auth_factors f
    JOIN public.users u ON u.id = f.user_id WHERE f.user_id = p_user AND u.is_active
$read$;

CREATE FUNCTION public.begin_totp_enrollment(p_user UUID,p_encrypted TEXT)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $enroll$
    WITH changed AS (
        INSERT INTO public.user_auth_factors (user_id,encrypted_totp)
        SELECT u.id,p_encrypted FROM public.users u WHERE u.id = p_user AND u.is_active
        ON CONFLICT (user_id) DO UPDATE SET encrypted_totp = EXCLUDED.encrypted_totp
        WHERE NOT user_auth_factors.totp_enabled RETURNING 1
    ) SELECT EXISTS(SELECT 1 FROM changed)
$enroll$;

CREATE FUNCTION public.consume_totp_counter(p_user UUID,p_encrypted TEXT,p_counter BIGINT,p_enrollment BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $consume$
BEGIN
    UPDATE public.user_auth_factors SET totp_enabled = TRUE,last_totp_counter = p_counter
    WHERE user_id = p_user AND encrypted_totp = p_encrypted AND totp_enabled <> p_enrollment
      AND (last_totp_counter IS NULL OR p_counter > last_totp_counter);
    IF NOT FOUND THEN RETURN FALSE; END IF;
    IF p_enrollment THEN
        UPDATE public.auth_sessions SET revoked_at = clock_timestamp()
        WHERE user_id = p_user AND revoked_at IS NULL;
    END IF;
    RETURN TRUE;
END;
$consume$;

CREATE FUNCTION public.set_transaction_pin(p_user UUID,p_hash TEXT)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $pin$
    WITH changed AS (
        INSERT INTO public.user_auth_factors (user_id,pin_hash)
        SELECT u.id,p_hash FROM public.users u WHERE u.id = p_user AND u.is_active
        ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash
        WHERE user_auth_factors.pin_hash IS NULL RETURNING 1
    ) SELECT EXISTS(SELECT 1 FROM changed)
$pin$;

-- Check the factor state under a lock immediately before issuing a
-- session, so concurrent enrollment cannot leave a password-only session.
CREATE FUNCTION public.create_auth_session_with_factor(
    p_user UUID,p_session UUID,p_expiry TIMESTAMPTZ,p_totp_verified BOOLEAN
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $session$
DECLARE required BOOLEAN;
BEGIN
    SELECT totp_enabled INTO required FROM public.user_auth_factors WHERE user_id = p_user FOR SHARE;
    IF required AND p_totp_verified IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Authentication factor required' USING ERRCODE = '42501';
    END IF;
    PERFORM public.create_auth_session(p_user,p_session,p_expiry);
END;
$session$;
REVOKE EXECUTE ON FUNCTION public.create_auth_session(UUID,UUID,TIMESTAMPTZ) FROM fintrans_app;
REVOKE ALL ON FUNCTION public.create_auth_session_with_factor(UUID,UUID,TIMESTAMPTZ,BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_auth_session_with_factor(UUID,UUID,TIMESTAMPTZ,BOOLEAN) TO fintrans_app;

REVOKE ALL ON public.user_auth_factors FROM PUBLIC,fintrans_app;
REVOKE ALL ON FUNCTION public.read_auth_factors(UUID),public.begin_totp_enrollment(UUID,TEXT),
    public.consume_totp_counter(UUID,TEXT,BIGINT,BOOLEAN),public.set_transaction_pin(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_auth_factors(UUID),public.begin_totp_enrollment(UUID,TEXT),
    public.consume_totp_counter(UUID,TEXT,BIGINT,BOOLEAN),public.set_transaction_pin(UUID,TEXT) TO fintrans_app;

COMMIT;
