\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised login history migration'; END IF;
END;
$guard$;

CREATE INDEX auth_sessions_owner_recent_idx ON public.auth_sessions(user_id,created_at DESC);

CREATE FUNCTION public.list_security_login_history(p_user UUID)
RETURNS TABLE(created_at TIMESTAMPTZ,expires_at TIMESTAMPTZ,revoked_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $history$
    SELECT s.created_at,s.expires_at,s.revoked_at
    FROM public.auth_sessions s JOIN public.users u ON u.id=s.user_id AND u.is_active
    WHERE s.user_id=p_user
    ORDER BY s.created_at DESC,s.id DESC LIMIT 25
$history$;
REVOKE ALL ON FUNCTION public.list_security_login_history(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_security_login_history(UUID) TO fintrans_app;
COMMIT;
