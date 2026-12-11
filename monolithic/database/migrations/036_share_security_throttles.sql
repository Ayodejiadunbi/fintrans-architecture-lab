\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised security throttle migration'; END IF;
END;
$guard$;

CREATE TABLE public.security_throttle_buckets (
    scope TEXT NOT NULL,
    subject_digest TEXT NOT NULL CHECK (subject_digest ~ '^[0-9a-f]{64}$'),
    attempts INTEGER NOT NULL CHECK (attempts BETWEEN 1 AND 32767),
    expires_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (scope, subject_digest)
);
CREATE INDEX security_throttle_expiry ON public.security_throttle_buckets(expires_at);
REVOKE ALL ON public.security_throttle_buckets FROM PUBLIC, fintrans_app;

CREATE FUNCTION public.consume_security_budget(p_scope TEXT,p_digest TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $consume$
DECLARE
    budget INTEGER;
    checked_at TIMESTAMPTZ := statement_timestamp();
    hit public.security_throttle_buckets%ROWTYPE;
BEGIN
    budget := CASE p_scope
        WHEN 'register-ip' THEN 20
        WHEN 'login-ip' THEN 60
        WHEN 'login-account' THEN 8
        WHEN 'recovery-request-ip' THEN 20
        WHEN 'recovery-request-account' THEN 4
        WHEN 'factor-account' THEN 8
        WHEN 'financial-account' THEN 60
        WHEN 'pin-account' THEN 8
    END;
    IF budget IS NULL THEN RAISE EXCEPTION 'Unknown throttle scope' USING ERRCODE = '22023'; END IF;

    INSERT INTO public.security_throttle_buckets AS existing (scope,subject_digest,attempts,expires_at)
    VALUES (p_scope,p_digest,1,checked_at + INTERVAL '1 minute')
    ON CONFLICT (scope,subject_digest) DO UPDATE
    SET attempts = CASE WHEN existing.expires_at <= checked_at THEN 1
                        ELSE LEAST(existing.attempts + 1,32767) END,
        expires_at = CASE WHEN existing.expires_at <= checked_at THEN checked_at + INTERVAL '1 minute'
                          ELSE existing.expires_at END
    RETURNING * INTO hit;

    IF hit.attempts <= budget THEN RETURN 0; END IF;
    RETURN GREATEST(1,ceil(extract(epoch FROM hit.expires_at - checked_at))::INTEGER);
END;
$consume$;

REVOKE ALL ON FUNCTION public.consume_security_budget(TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.consume_security_budget(TEXT,TEXT) TO fintrans_app;
COMMIT;
