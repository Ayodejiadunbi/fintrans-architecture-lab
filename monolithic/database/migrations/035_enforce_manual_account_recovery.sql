\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised account recovery migration'; END IF;
END;
$guard$;

CREATE TABLE public.account_recovery_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id),
    kind TEXT NOT NULL CHECK (kind IN ('password','authenticator')),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    identity_review_id UUID UNIQUE,
    grant_digest TEXT UNIQUE CHECK (grant_digest ~ '^[0-9a-f]{64}$'),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp() + INTERVAL '1 day'),
    consumed_at TIMESTAMPTZ,
    CHECK ((identity_review_id IS NULL) = (grant_digest IS NULL))
);
CREATE INDEX account_recovery_by_customer ON public.account_recovery_requests(user_id,kind,expires_at);
REVOKE ALL ON public.account_recovery_requests FROM PUBLIC,fintrans_app,fintrans_password_recovery_operator;

CREATE FUNCTION public.record_account_recovery_event(p_user UUID,p_request UUID,p_action TEXT,p_kind TEXT,p_message TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $record$
BEGIN
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES (p_user,p_action,'account_recovery',p_request,jsonb_build_object('kind',p_kind,'loginRole',session_user),'success');
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES (p_user,'Account recovery',p_message,'security');
END;
$record$;

CREATE FUNCTION public.request_account_recovery(p_email TEXT,p_kind TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $request$
DECLARE customer UUID; request_id UUID;
BEGIN
    SELECT id INTO customer FROM public.users WHERE email = p_email AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;
    IF EXISTS (SELECT 1 FROM public.account_recovery_requests WHERE user_id = customer AND kind = p_kind
        AND consumed_at IS NULL AND expires_at > clock_timestamp())
    THEN RETURN; END IF;
    INSERT INTO public.account_recovery_requests(user_id,kind) VALUES (customer,p_kind) RETURNING id INTO request_id;
    PERFORM public.record_account_recovery_event(customer,request_id,'ACCOUNT_RECOVERY_REQUESTED',p_kind,
        'A recovery request was received. Contact the Help Centre if you did not request it.');
END;
$request$;

CREATE FUNCTION public.approve_account_recovery(p_request UUID,p_kind TEXT,p_review UUID,p_digest TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $approve$
DECLARE customer UUID;
BEGIN
    UPDATE public.account_recovery_requests SET identity_review_id = p_review,grant_digest = p_digest,
        expires_at = clock_timestamp() + INTERVAL '15 minutes'
    WHERE id = p_request AND kind = p_kind AND identity_review_id IS NULL AND consumed_at IS NULL
      AND expires_at > clock_timestamp() AND p_review IS NOT NULL AND p_digest IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users WHERE id = user_id AND is_active)
    RETURNING user_id INTO customer;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    PERFORM public.record_account_recovery_event(customer,p_request,'ACCOUNT_RECOVERY_APPROVED',p_kind,
        'Your recovery request was approved following identity review.');
    RETURN TRUE;
END;
$approve$;

CREATE FUNCTION public.consume_account_recovery(p_user UUID,p_kind TEXT,p_digest TEXT)
RETURNS UUID LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $consume$
    UPDATE public.account_recovery_requests SET consumed_at = clock_timestamp()
    WHERE user_id = p_user AND kind = p_kind AND grant_digest = p_digest AND consumed_at IS NULL
      AND expires_at > clock_timestamp() RETURNING id
$consume$;

CREATE OR REPLACE FUNCTION public.apply_reviewed_password_reset(p_user UUID,p_digest TEXT,p_hash TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $reset$
DECLARE request_id UUID;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    SELECT public.consume_account_recovery(p_user,'password',p_digest) INTO request_id;
    IF request_id IS NULL THEN RETURN FALSE; END IF;
    UPDATE public.users SET password_hash = p_hash WHERE id = p_user;
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = p_user AND revoked_at IS NULL;
    PERFORM public.record_account_recovery_event(p_user,request_id,'PASSWORD_RESET_COMPLETED','password',
        'Your password changed and your existing sessions were revoked.');
    RETURN TRUE;
END;
$reset$;

CREATE OR REPLACE FUNCTION public.recover_totp(p_user UUID,p_digest TEXT,p_session UUID,p_expiry TIMESTAMPTZ,p_password TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $recover$
DECLARE request_id UUID;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active AND password_hash = p_password FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    SELECT public.consume_account_recovery(p_user,'authenticator',p_digest) INTO request_id;
    IF request_id IS NULL THEN RETURN FALSE; END IF;
    INSERT INTO public.user_auth_factors(user_id,recovery_session) VALUES (p_user,p_session)
    ON CONFLICT (user_id) DO UPDATE SET encrypted_totp = NULL,totp_enabled = FALSE,
        last_totp_counter = NULL,recovery_session = EXCLUDED.recovery_session;
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp() WHERE user_id = p_user AND revoked_at IS NULL;
    PERFORM public.create_auth_session(p_user,p_session,p_expiry);
    PERFORM public.record_account_recovery_event(p_user,request_id,'AUTHENTICATOR_RECOVERY_COMPLETED','authenticator',
        'Your authenticator was reset. Re-enrol to restore access.');
    RETURN TRUE;
END;
$recover$;

CREATE FUNCTION public.confirm_bound_totp_enrollment(p_user UUID,p_session UUID,p_encrypted TEXT,p_counter BIGINT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $confirm$
DECLARE recovery UUID;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    SELECT recovery_session INTO recovery FROM public.user_auth_factors WHERE user_id = p_user;
    IF (recovery IS NOT NULL AND recovery IS DISTINCT FROM p_session)
       OR NOT EXISTS (SELECT 1 FROM public.read_auth_identity(p_user,p_session))
       OR NOT public.consume_totp_counter(p_user,p_encrypted,p_counter,TRUE)
    THEN RETURN FALSE; END IF;
    UPDATE public.user_auth_factors SET recovery_session = NULL WHERE user_id = p_user;
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES (p_user,'Authenticator configured','Your authenticator changed and your existing sessions were revoked.','security');
    RETURN TRUE;
END;
$confirm$;

REVOKE EXECUTE ON FUNCTION public.approve_password_reset(UUID,UUID,TEXT) FROM fintrans_password_recovery_operator;
REVOKE EXECUTE ON FUNCTION public.save_totp_recovery_codes(UUID,UUID,TEXT,BIGINT,BOOLEAN,TEXT[]) FROM fintrans_app;
REVOKE ALL ON FUNCTION public.request_account_recovery(TEXT,TEXT),
    public.approve_account_recovery(UUID,TEXT,UUID,TEXT),
    public.confirm_bound_totp_enrollment(UUID,UUID,TEXT,BIGINT),
    public.consume_account_recovery(UUID,TEXT,TEXT),
    public.record_account_recovery_event(UUID,UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_account_recovery(TEXT,TEXT),
    public.confirm_bound_totp_enrollment(UUID,UUID,TEXT,BIGINT) TO fintrans_app;
GRANT EXECUTE ON FUNCTION public.approve_account_recovery(UUID,TEXT,UUID,TEXT) TO fintrans_password_recovery_operator;

COMMIT;
