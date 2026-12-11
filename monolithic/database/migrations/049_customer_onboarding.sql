\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised onboarding migration'; END IF;
END;
$guard$;

CREATE TABLE public.customer_onboarding_submissions (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.customer_onboarding_submissions FROM PUBLIC,fintrans_app;

CREATE FUNCTION public.read_customer_onboarding(p_user UUID)
RETURNS TABLE(submitted BOOLEAN,residence_country TEXT,nationality_country TEXT,kyc_status TEXT,aml_status TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $read$
    SELECT s.user_id IS NOT NULL,p.residence_country_code::TEXT,p.nationality_country_code::TEXT,p.kyc_status::TEXT,p.aml_status::TEXT
    FROM public.customer_regulatory_profiles p JOIN public.users u ON u.id=p.user_id
    LEFT JOIN public.customer_onboarding_submissions s ON s.user_id=u.id
    WHERE p.user_id=p_user AND u.is_active AND u.role='customer' AND p.is_simulated
$read$;

CREATE FUNCTION public.submit_customer_onboarding(p_user UUID,p_residence TEXT,p_nationality TEXT,p_preferred TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $submit$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.countries WHERE code=p_residence AND is_active)
       OR NOT EXISTS(SELECT 1 FROM public.countries WHERE code=p_nationality AND is_active)
       OR p_preferred IS NULL OR char_length(p_preferred)>80 OR p_preferred ~ '[[:cntrl:]]'
    THEN RAISE EXCEPTION 'Invalid onboarding profile' USING ERRCODE='22023'; END IF;

    PERFORM 1 FROM public.customer_regulatory_profiles p JOIN public.users u ON u.id=p.user_id
    WHERE p.user_id=p_user AND u.is_active AND u.role='customer' AND p.is_simulated
      AND p.kyc_status='pending' AND p.aml_status='pending'
      AND p.residence_country_code IS NULL AND p.nationality_country_code IS NULL
    FOR UPDATE OF p;
    IF NOT FOUND THEN RETURN FALSE; END IF;

    INSERT INTO public.customer_onboarding_submissions(user_id) VALUES (p_user);
    UPDATE public.customer_regulatory_profiles
    SET residence_country_code=p_residence,nationality_country_code=p_nationality
    WHERE user_id=p_user;
    IF p_preferred<>'' THEN
        INSERT INTO public.welcome_preferences(user_id,settings)
        VALUES(p_user,jsonb_build_object('preferredName',p_preferred))
        ON CONFLICT(user_id) DO UPDATE SET settings=welcome_preferences.settings||excluded.settings;
    END IF;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
    VALUES(p_user,'SIMULATED_CUSTOMER_PROFILE_SUBMITTED','customer',p_user,'success');
    RETURN TRUE;
END;
$submit$;
REVOKE ALL ON FUNCTION public.read_customer_onboarding(UUID),public.submit_customer_onboarding(UUID,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_customer_onboarding(UUID),public.submit_customer_onboarding(UUID,TEXT,TEXT,TEXT) TO fintrans_app;
COMMIT;
