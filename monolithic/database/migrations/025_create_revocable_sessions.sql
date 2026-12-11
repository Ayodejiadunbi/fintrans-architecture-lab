\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test', 'fintrans_rollback_test', 'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised session migration';
    END IF;
END;
$guard$;

CREATE TABLE public.auth_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES public.users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    CHECK (isfinite(expires_at) AND expires_at > created_at)
);

CREATE INDEX auth_sessions_expiry ON public.auth_sessions (expires_at);

CREATE FUNCTION public.create_auth_session(p_user UUID, p_session UUID, p_expiry TIMESTAMPTZ)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $create$
BEGIN
    IF p_expiry > clock_timestamp() + INTERVAL '1 hour'
       OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user AND is_active) THEN
        RAISE EXCEPTION 'Session rejected' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.auth_sessions (id, user_id, expires_at) VALUES (p_session, p_user, p_expiry);
END;
$create$;

CREATE FUNCTION public.read_auth_identity(p_user UUID, p_session UUID)
RETURNS TABLE (role VARCHAR(20))
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $identity$
    SELECT u.role FROM public.users u
    WHERE u.id = p_user AND u.is_active
      AND (p_session IS NULL OR EXISTS (
        SELECT 1 FROM public.auth_sessions s WHERE s.user_id = u.id AND s.id = p_session
          AND s.revoked_at IS NULL AND s.expires_at > statement_timestamp()
      ))
$identity$;

CREATE FUNCTION public.revoke_auth_session(p_user UUID, p_session UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $revoke$
    UPDATE public.auth_sessions SET revoked_at = clock_timestamp()
    WHERE id = p_session AND user_id = p_user AND revoked_at IS NULL
$revoke$;

REVOKE ALL ON public.auth_sessions FROM PUBLIC, fintrans_app;
REVOKE ALL ON FUNCTION public.create_auth_session(UUID,UUID,TIMESTAMPTZ),
    public.read_auth_identity(UUID,UUID), public.revoke_auth_session(UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_auth_session(UUID,UUID,TIMESTAMPTZ),
    public.read_auth_identity(UUID,UUID), public.revoke_auth_session(UUID,UUID) TO fintrans_app;

COMMIT;
