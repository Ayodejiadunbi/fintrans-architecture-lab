\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised registration migration'; END IF;
END;
$guard$;

CREATE TABLE public.registration_drafts (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL,
    mobile_digest TEXT NOT NULL,
    envelope TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp()+interval '24 hours'),
    email_verified_at TIMESTAMPTZ,
    mobile_verified_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);
CREATE INDEX registration_drafts_expiry ON public.registration_drafts(expires_at);

CREATE TABLE public.registration_contact_budgets (
    channel TEXT CHECK(channel IN ('email','mobile')),
    contact_key TEXT,
    started_at TIMESTAMPTZ NOT NULL,
    last_sent_at TIMESTAMPTZ NOT NULL,
    sent SMALLINT NOT NULL CHECK(sent BETWEEN 1 AND 6),
    failures SMALLINT NOT NULL CHECK(failures BETWEEN 0 AND 15),
    PRIMARY KEY(channel,contact_key)
);

CREATE TABLE public.registration_challenges (
    draft_id UUID REFERENCES public.registration_drafts(id) ON DELETE CASCADE,
    channel TEXT CHECK(channel IN ('email','mobile')),
    digest TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
    PRIMARY KEY(draft_id,channel)
);

CREATE TABLE public.registered_personal_profiles (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    draft_id UUID NOT NULL UNIQUE,
    envelope TEXT NOT NULL,
    email_verified_at TIMESTAMPTZ NOT NULL,
    mobile_verified_at TIMESTAMPTZ NOT NULL
);

REVOKE ALL ON public.registration_drafts,public.registration_contact_budgets,
    public.registration_challenges,public.registered_personal_profiles FROM PUBLIC,fintrans_app;
REVOKE INSERT ON public.users FROM fintrans_app;

CREATE FUNCTION public.start_personal_registration(p_id UUID,p_email TEXT,p_mobile_digest TEXT,p_envelope TEXT)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $start$
    INSERT INTO public.registration_drafts(id,email,mobile_digest,envelope)
    VALUES(p_id,p_email,p_mobile_digest,p_envelope)
$start$;

CREATE FUNCTION public.read_personal_registration(p_id UUID)
RETURNS TABLE(envelope TEXT,email_verified BOOLEAN,mobile_verified BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $read$
    SELECT envelope,email_verified_at IS NOT NULL,mobile_verified_at IS NOT NULL
    FROM public.registration_drafts WHERE id=p_id AND expires_at>statement_timestamp() AND completed_at IS NULL
$read$;

CREATE FUNCTION public.issue_registration_challenge(p_id UUID,p_channel TEXT,p_digest TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $issue$
DECLARE d public.registration_drafts;
        contact TEXT;
        checked_at TIMESTAMPTZ;
BEGIN
    SELECT * INTO d FROM public.registration_drafts WHERE id=p_id FOR UPDATE;
    checked_at := clock_timestamp();
    IF NOT FOUND OR d.expires_at<=checked_at OR d.completed_at IS NOT NULL
       OR p_channel NOT IN ('email','mobile')
       OR (p_channel='email' AND d.email_verified_at IS NOT NULL)
       OR (p_channel='mobile' AND (d.email_verified_at IS NULL OR d.mobile_verified_at IS NOT NULL))
    THEN RETURN FALSE; END IF;
    contact := CASE WHEN p_channel='email' THEN d.email ELSE d.mobile_digest END;
    INSERT INTO public.registration_contact_budgets AS b(channel,contact_key,started_at,last_sent_at,sent,failures)
    VALUES(p_channel,contact,checked_at,checked_at,1,0)
    ON CONFLICT(channel,contact_key) DO UPDATE
    SET started_at=CASE WHEN b.started_at<=checked_at-interval '24 hours' THEN checked_at ELSE b.started_at END,
        last_sent_at=checked_at,
        sent=CASE WHEN b.started_at<=checked_at-interval '24 hours' THEN 1 ELSE b.sent+1 END,
        failures=CASE WHEN b.started_at<=checked_at-interval '24 hours' THEN 0 ELSE b.failures END
    WHERE b.last_sent_at<=checked_at-interval '60 seconds'
      AND (b.started_at<=checked_at-interval '24 hours' OR (b.sent<6 AND b.failures<15));
    IF NOT FOUND THEN RETURN FALSE; END IF;
    -- A replacement invalidates the old code, including when a new draft is used.
    DELETE FROM public.registration_challenges c USING public.registration_drafts old
    WHERE old.id=c.draft_id AND c.channel=p_channel
       AND (CASE WHEN p_channel='email' THEN old.email ELSE old.mobile_digest END)=contact;
    INSERT INTO public.registration_challenges(draft_id,channel,digest,expires_at)
    VALUES(p_id,p_channel,p_digest,checked_at+interval '10 minutes');
    RETURN TRUE;
END;
$issue$;

CREATE FUNCTION public.check_registration_challenge(p_id UUID,p_channel TEXT,p_digest TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $verify$
DECLARE d public.registration_drafts;
        b public.registration_contact_budgets;
        c public.registration_challenges;
        checked_at TIMESTAMPTZ;
BEGIN
    SELECT * INTO d FROM public.registration_drafts WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR d.completed_at IS NOT NULL OR p_channel NOT IN ('email','mobile') THEN RETURN FALSE; END IF;

    SELECT * INTO b FROM public.registration_contact_budgets
    WHERE channel=p_channel AND contact_key=CASE WHEN p_channel='email' THEN d.email ELSE d.mobile_digest END
    FOR UPDATE;
    IF NOT FOUND OR b.failures>=15 THEN RETURN FALSE; END IF;

    SELECT * INTO c FROM public.registration_challenges WHERE draft_id=p_id AND channel=p_channel FOR UPDATE;
    checked_at := clock_timestamp();
    IF NOT FOUND OR d.expires_at<=checked_at OR c.expires_at<=checked_at OR c.attempts>=5 THEN RETURN FALSE; END IF;
    IF c.digest IS DISTINCT FROM p_digest THEN
        UPDATE public.registration_challenges SET attempts=attempts+1 WHERE draft_id=p_id AND channel=p_channel;
        UPDATE public.registration_contact_budgets SET failures=failures+1 WHERE channel=b.channel AND contact_key=b.contact_key;
        RETURN FALSE;
    END IF;
    DELETE FROM public.registration_challenges WHERE draft_id=p_id AND channel=p_channel;
    UPDATE public.registration_drafts
    SET email_verified_at=CASE WHEN p_channel='email' THEN checked_at ELSE email_verified_at END,
        mobile_verified_at=CASE WHEN p_channel='mobile' THEN checked_at ELSE mobile_verified_at END
    WHERE id=p_id;
    RETURN TRUE;
END;
$verify$;

CREATE FUNCTION public.complete_personal_registration(p_id UUID,p_full_name TEXT,p_password_hash TEXT,p_residence TEXT,p_nationality TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $complete$
DECLARE d public.registration_drafts;
        new_id UUID;
BEGIN
    SELECT * INTO d FROM public.registration_drafts WHERE id=p_id FOR UPDATE;
    IF NOT FOUND OR d.completed_at IS NOT NULL OR d.expires_at<=clock_timestamp()
       OR d.email_verified_at IS NULL OR d.mobile_verified_at IS NULL
    THEN RETURN FALSE; END IF;

    INSERT INTO public.users(full_name,email,password_hash)
    VALUES(p_full_name,d.email,p_password_hash)
    ON CONFLICT(email) DO NOTHING RETURNING id INTO new_id;
    IF new_id IS NOT NULL THEN
        INSERT INTO public.registered_personal_profiles(user_id,draft_id,envelope,email_verified_at,mobile_verified_at)
        VALUES(new_id,p_id,d.envelope,d.email_verified_at,d.mobile_verified_at);
        UPDATE public.customer_regulatory_profiles
        SET residence_country_code=p_residence,nationality_country_code=p_nationality WHERE user_id=new_id;
        INSERT INTO public.customer_onboarding_submissions(user_id) VALUES(new_id);
        INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
        VALUES(new_id,'SIMULATED_VERIFIED_REGISTRATION_COMPLETED','customer',new_id,'success');
    END IF;
    UPDATE public.registration_drafts SET completed_at=clock_timestamp(),envelope='' WHERE id=p_id;
    RETURN TRUE;
END;
$complete$;

REVOKE ALL ON FUNCTION public.start_personal_registration(UUID,TEXT,TEXT,TEXT),public.read_personal_registration(UUID),
    public.issue_registration_challenge(UUID,TEXT,TEXT),public.check_registration_challenge(UUID,TEXT,TEXT),
    public.complete_personal_registration(UUID,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_personal_registration(UUID,TEXT,TEXT,TEXT),public.read_personal_registration(UUID),
    public.issue_registration_challenge(UUID,TEXT,TEXT),public.check_registration_challenge(UUID,TEXT,TEXT),
    public.complete_personal_registration(UUID,TEXT,TEXT,TEXT,TEXT) TO fintrans_app;
CREATE FUNCTION public.change_authenticated_password(p_user UUID,p_old_hash TEXT,p_new_hash TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $change$
BEGIN
    UPDATE public.users SET password_hash=p_new_hash
    WHERE id=p_user AND is_active AND password_hash=p_old_hash;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE user_id=p_user AND revoked_at IS NULL;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
    VALUES(p_user,'PASSWORD_CHANGED','customer',p_user,'success');
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES(p_user,'FinTrans security','Your password changed and your existing sessions were revoked.','security');
    RETURN TRUE;
END;
$change$;
REVOKE ALL ON FUNCTION public.change_authenticated_password(UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.change_authenticated_password(UUID,TEXT,TEXT) TO fintrans_app;
COMMIT;
