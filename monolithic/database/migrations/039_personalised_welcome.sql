\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised welcome migration'; END IF;
END;
$guard$;

CREATE TABLE public.welcome_preferences (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    country VARCHAR(2) REFERENCES public.countries(code),
    settings JSONB NOT NULL CHECK (jsonb_typeof(settings)='object')
);
REVOKE ALL ON public.welcome_preferences FROM PUBLIC,fintrans_app;

CREATE FUNCTION public.read_welcome_profile(p_user UUID)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $read$
    SELECT coalesce(p.settings,'{}'::JSONB) || jsonb_build_object(
        'country',p.country,
        'membershipDate',CASE WHEN p.settings->>'anniversary'='true'
            THEN to_char(u.created_at AT TIME ZONE 'UTC','YYYY-MM-DD') END
    )
    FROM public.users u LEFT JOIN public.welcome_preferences p ON p.user_id=u.id
    WHERE u.id=p_user AND u.is_active AND u.role='customer'
$read$;

CREATE FUNCTION public.save_welcome_preferences(p_user UUID,p_country TEXT,p_settings JSONB)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $save$
    WITH saved AS (
        INSERT INTO public.welcome_preferences(user_id,country,settings)
        SELECT u.id,p_country,p_settings FROM public.users u
        WHERE u.id=p_user AND u.is_active AND u.role='customer'
          AND (p_country IS NULL OR EXISTS (SELECT 1 FROM public.countries WHERE code=p_country AND is_active))
        ON CONFLICT(user_id) DO UPDATE SET country=excluded.country,settings=excluded.settings
        RETURNING 1
    ) SELECT EXISTS(SELECT 1 FROM saved)
$save$;
REVOKE ALL ON FUNCTION public.read_welcome_profile(UUID),public.save_welcome_preferences(UUID,TEXT,JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_welcome_profile(UUID),public.save_welcome_preferences(UUID,TEXT,JSONB) TO fintrans_app;
COMMIT;
