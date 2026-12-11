\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised security factors migration'; END IF;
END;
$guard$;

ALTER TABLE public.user_auth_factors ADD COLUMN recovery_session UUID;
CREATE TABLE public.auth_recovery_codes (
    user_id UUID NOT NULL REFERENCES public.users(id),
    digest TEXT NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
    PRIMARY KEY (user_id, digest)
);
REVOKE ALL ON public.auth_recovery_codes FROM PUBLIC, fintrans_app;

CREATE FUNCTION public.issue_bound_auth_session(p_user UUID,p_session UUID,p_expiry TIMESTAMPTZ,p_factor TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $session$
DECLARE f public.user_auth_factors%ROWTYPE;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    SELECT * INTO f FROM public.user_auth_factors WHERE user_id = p_user FOR SHARE;
    IF f.recovery_session IS NOT NULL OR
       (CASE WHEN f.totp_enabled THEN f.encrypted_totp ELSE NULL END) IS DISTINCT FROM p_factor
    THEN RETURN FALSE; END IF;
    PERFORM public.create_auth_session(p_user,p_session,p_expiry);
    RETURN TRUE;
END;
$session$;

CREATE FUNCTION public.begin_bound_totp_enrollment(p_user UUID,p_session UUID,p_encrypted TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $enroll$
DECLARE recovery UUID;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    SELECT recovery_session INTO recovery FROM public.user_auth_factors WHERE user_id = p_user;
    IF (recovery IS NOT NULL AND recovery IS DISTINCT FROM p_session)
       OR NOT EXISTS (SELECT 1 FROM public.read_auth_identity(p_user,p_session))
    THEN RETURN FALSE; END IF;
    RETURN public.begin_totp_enrollment(p_user,p_encrypted);
END;
$enroll$;

CREATE FUNCTION public.save_totp_recovery_codes(
    p_user UUID,p_session UUID,p_encrypted TEXT,p_counter BIGINT,p_enrollment BOOLEAN,p_codes TEXT[]
)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $codes$
DECLARE recovery UUID;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    SELECT recovery_session INTO recovery FROM public.user_auth_factors WHERE user_id = p_user;
    IF cardinality(p_codes) IS DISTINCT FROM 8
       OR (recovery IS NOT NULL AND recovery IS DISTINCT FROM p_session)
       OR NOT EXISTS (SELECT 1 FROM public.read_auth_identity(p_user,p_session))
       OR NOT public.consume_totp_counter(p_user,p_encrypted,p_counter,p_enrollment)
    THEN RETURN FALSE; END IF;
    DELETE FROM public.auth_recovery_codes WHERE user_id = p_user;
    INSERT INTO public.auth_recovery_codes SELECT p_user, digest FROM unnest(p_codes) AS c(digest);
    UPDATE public.user_auth_factors SET recovery_session = NULL WHERE user_id = p_user;
    RETURN TRUE;
END;
$codes$;

CREATE FUNCTION public.recover_totp(p_user UUID,p_digest TEXT,p_session UUID,p_expiry TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $recover$
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    DELETE FROM public.auth_recovery_codes WHERE user_id = p_user AND digest = p_digest;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    UPDATE public.user_auth_factors SET encrypted_totp = NULL,totp_enabled = FALSE,
        last_totp_counter = NULL,recovery_session = p_session WHERE user_id = p_user;
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = p_user AND revoked_at IS NULL;
    PERFORM public.create_auth_session(p_user,p_session,p_expiry);
    INSERT INTO public.audit_logs (user_id,action,resource_type,resource_id,details,status)
    VALUES (p_user,'AUTHENTICATOR_RECOVERY','user',p_user,'{}','success');
    RETURN TRUE;
END;
$recover$;

CREATE FUNCTION public.consume_login_totp(p_user UUID,p_encrypted TEXT,p_counter BIGINT)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $consume$ SELECT public.consume_totp_counter(p_user,p_encrypted,p_counter,FALSE) $consume$;

REVOKE EXECUTE ON FUNCTION public.consume_totp_counter(UUID,TEXT,BIGINT,BOOLEAN),
    public.create_auth_session_with_factor(UUID,UUID,TIMESTAMPTZ,BOOLEAN),
    public.begin_totp_enrollment(UUID,TEXT) FROM fintrans_app;
REVOKE ALL ON FUNCTION public.consume_login_totp(UUID,TEXT,BIGINT), public.issue_bound_auth_session(UUID,UUID,TIMESTAMPTZ,TEXT),
    public.begin_bound_totp_enrollment(UUID,UUID,TEXT),
    public.save_totp_recovery_codes(UUID,UUID,TEXT,BIGINT,BOOLEAN,TEXT[]),
    public.recover_totp(UUID,TEXT,UUID,TIMESTAMPTZ) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_login_totp(UUID,TEXT,BIGINT), public.issue_bound_auth_session(UUID,UUID,TIMESTAMPTZ,TEXT),
    public.begin_bound_totp_enrollment(UUID,UUID,TEXT),
    public.save_totp_recovery_codes(UUID,UUID,TEXT,BIGINT,BOOLEAN,TEXT[]),
    public.recover_totp(UUID,TEXT,UUID,TIMESTAMPTZ) TO fintrans_app;

COMMIT;
