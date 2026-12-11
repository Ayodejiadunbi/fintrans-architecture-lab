\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised password recovery migration'; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fintrans_password_recovery_operator') THEN
        CREATE ROLE fintrans_password_recovery_operator NOLOGIN;
    END IF;
END;
$guard$;

CREATE TABLE public.reviewed_password_resets (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    review_id UUID NOT NULL UNIQUE,
    digest TEXT NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
    expires_at TIMESTAMPTZ NOT NULL
);
REVOKE ALL ON public.reviewed_password_resets FROM PUBLIC, fintrans_app, fintrans_password_recovery_operator;

CREATE FUNCTION public.approve_password_reset(p_user UUID,p_review UUID,p_digest TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $approve$
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    IF EXISTS (SELECT 1 FROM public.audit_logs WHERE action = 'PASSWORD_RESET_APPROVED' AND resource_id = p_review)
    THEN RETURN FALSE; END IF;
    INSERT INTO public.reviewed_password_resets(user_id,review_id,digest,expires_at)
    VALUES (p_user,p_review,p_digest,clock_timestamp() + INTERVAL '15 minutes')
    ON CONFLICT (user_id) DO UPDATE SET review_id = EXCLUDED.review_id, digest = EXCLUDED.digest,
        expires_at = EXCLUDED.expires_at;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES (p_user,'PASSWORD_RESET_APPROVED','identity_review',p_review,
        jsonb_build_object('operator',session_user),'success');
    RETURN TRUE;
END;
$approve$;

CREATE UNIQUE INDEX reviewed_password_reset_case_once ON public.audit_logs(resource_id)
WHERE action = 'PASSWORD_RESET_APPROVED';

CREATE FUNCTION public.apply_reviewed_password_reset(p_user UUID,p_digest TEXT,p_hash TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $reset$
DECLARE review UUID;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    DELETE FROM public.reviewed_password_resets
    WHERE user_id = p_user AND digest = p_digest AND expires_at > clock_timestamp()
    RETURNING review_id INTO review;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    UPDATE public.users SET password_hash = p_hash WHERE id = p_user;
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = p_user AND revoked_at IS NULL;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
    VALUES (p_user,'PASSWORD_RESET_COMPLETED','identity_review',review,'success');
    RETURN TRUE;
END;
$reset$;

-- Bind session issuance to the password version checked by bcrypt before
-- acquiring the user lock. A reset cannot leave a newly issued stale session.
CREATE FUNCTION public.issue_bound_auth_session(p_user UUID,p_session UUID,p_expiry TIMESTAMPTZ,p_factor TEXT,p_password TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $session$
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active AND password_hash = p_password FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    RETURN public.issue_bound_auth_session(p_user,p_session,p_expiry,p_factor);
END;
$session$;

CREATE FUNCTION public.recover_totp(p_user UUID,p_digest TEXT,p_session UUID,p_expiry TIMESTAMPTZ,p_password TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $recover$
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active AND password_hash = p_password FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    RETURN public.recover_totp(p_user,p_digest,p_session,p_expiry);
END;
$recover$;

REVOKE EXECUTE ON FUNCTION public.issue_bound_auth_session(UUID,UUID,TIMESTAMPTZ,TEXT),
    public.recover_totp(UUID,TEXT,UUID,TIMESTAMPTZ) FROM fintrans_app;
REVOKE ALL ON FUNCTION public.approve_password_reset(UUID,UUID,TEXT),
    public.apply_reviewed_password_reset(UUID,TEXT,TEXT),
    public.issue_bound_auth_session(UUID,UUID,TIMESTAMPTZ,TEXT,TEXT),
    public.recover_totp(UUID,TEXT,UUID,TIMESTAMPTZ,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_password_reset(UUID,UUID,TEXT) TO fintrans_password_recovery_operator;
GRANT EXECUTE ON FUNCTION public.apply_reviewed_password_reset(UUID,TEXT,TEXT),
    public.issue_bound_auth_session(UUID,UUID,TIMESTAMPTZ,TEXT,TEXT),
    public.recover_totp(UUID,TEXT,UUID,TIMESTAMPTZ,TEXT) TO fintrans_app;

COMMIT;
