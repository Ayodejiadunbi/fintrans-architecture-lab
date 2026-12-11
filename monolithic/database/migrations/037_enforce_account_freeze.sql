\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised account freeze migration'; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fintrans_restriction_operator') THEN
        CREATE ROLE fintrans_restriction_operator NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fintrans_restriction_reviewer') THEN
        CREATE ROLE fintrans_restriction_reviewer NOLOGIN;
    END IF;
END;
$guard$;

ALTER TABLE public.accounts ADD COLUMN outgoing_restriction_count INTEGER NOT NULL DEFAULT 0
    CHECK (outgoing_restriction_count >= 0);

CREATE TABLE public.account_restrictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES public.accounts(id),
    kind TEXT NOT NULL CHECK (kind IN ('customer','administrative','fraud','regulatory')),
    imposed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    imposed_by NAME NOT NULL DEFAULT session_user,
    release_requested_by NAME,
    release_review_id UUID UNIQUE,
    lifted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX account_restriction_open_kind
    ON public.account_restrictions(account_id,kind) WHERE lifted_at IS NULL;
REVOKE ALL ON public.account_restrictions FROM PUBLIC,fintrans_app;

CREATE FUNCTION public.guard_frozen_account_debit()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $debit$
BEGIN
    IF OLD.outgoing_restriction_count > 0 AND NEW.balance < OLD.balance THEN
        RAISE EXCEPTION 'Outgoing funds restricted' USING ERRCODE = 'AF001';
    END IF;
    RETURN NEW;
END;
$debit$;

CREATE TRIGGER block_frozen_account_debit
BEFORE UPDATE OF balance ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.guard_frozen_account_debit();

CREATE FUNCTION public.record_account_restriction_change(p_customer UUID,p_account UUID,p_kind TEXT,p_event TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $audit$
BEGIN
    UPDATE public.accounts SET outgoing_restriction_count = (
        SELECT count(*) FROM public.account_restrictions WHERE account_id=p_account AND lifted_at IS NULL
    ) WHERE id=p_account;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES (p_customer,p_event,'account',p_account,jsonb_build_object('kind',p_kind,'loginRole',session_user),'success');
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES (p_customer,'Account security updated',
        'An outgoing restriction on your account changed. Other restrictions may still apply.','security');
END;
$audit$;

CREATE FUNCTION public.set_customer_account_freeze(p_user UUID,p_session UUID,p_account UUID,p_freeze BOOLEAN)
RETURNS TABLE(customer_frozen BOOLEAN,outgoing_blocked BOOLEAN)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $customer$
BEGIN
    PERFORM 1 FROM public.accounts WHERE id=p_account AND user_id=p_user AND is_active FOR UPDATE;
    IF NOT FOUND OR p_session IS NULL OR p_freeze IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.read_auth_identity(p_user,p_session) WHERE role='customer'
    ) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE = 'AF002'; END IF;
    IF p_freeze THEN
        INSERT INTO public.account_restrictions(account_id,kind) VALUES (p_account,'customer')
        ON CONFLICT (account_id,kind) WHERE lifted_at IS NULL DO NOTHING;
    ELSE
        UPDATE public.account_restrictions SET lifted_at=clock_timestamp()
        WHERE account_id=p_account AND kind='customer' AND lifted_at IS NULL;
    END IF;
    IF FOUND THEN
        PERFORM public.record_account_restriction_change(p_user,p_account,'customer',
            CASE WHEN p_freeze THEN 'ACCOUNT_RESTRICTION_APPLIED' ELSE 'ACCOUNT_RESTRICTION_LIFTED' END);
    END IF;
    RETURN QUERY SELECT EXISTS(SELECT 1 FROM public.account_restrictions
        WHERE account_id=p_account AND kind='customer' AND lifted_at IS NULL),
        a.outgoing_restriction_count>0 FROM public.accounts a WHERE a.id=p_account;
END;
$customer$;

CREATE FUNCTION public.operate_account_restriction(p_account UUID,p_kind TEXT,p_action TEXT,p_review UUID DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $operator$
DECLARE customer UUID; restriction UUID;
BEGIN
    IF p_kind NOT IN ('administrative','fraud','regulatory') OR p_kind IS NULL
       OR p_action NOT IN ('impose','lift','request_review') OR p_action IS NULL
       OR (p_action='lift' AND p_kind<>'administrative')
       OR (p_action='request_review' AND (p_kind='administrative' OR p_review IS NULL))
    THEN RAISE EXCEPTION 'Invalid restriction action' USING ERRCODE='22023'; END IF;
    SELECT user_id INTO customer FROM public.accounts WHERE id=p_account AND is_active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='AF002'; END IF;

    IF p_action='impose' THEN
        INSERT INTO public.account_restrictions(account_id,kind) VALUES (p_account,p_kind)
        ON CONFLICT (account_id,kind) WHERE lifted_at IS NULL DO NOTHING RETURNING id INTO restriction;
    ELSIF p_action='lift' THEN
        UPDATE public.account_restrictions SET lifted_at=clock_timestamp()
        WHERE account_id=p_account AND kind=p_kind AND lifted_at IS NULL RETURNING id INTO restriction;
    ELSE
        UPDATE public.account_restrictions SET release_requested_by=session_user,release_review_id=p_review
        WHERE account_id=p_account AND kind=p_kind AND lifted_at IS NULL AND release_review_id IS NULL
        RETURNING id INTO restriction;
    END IF;
    IF restriction IS NOT NULL THEN
        PERFORM public.record_account_restriction_change(customer,p_account,p_kind,
            CASE p_action WHEN 'impose' THEN 'ACCOUNT_RESTRICTION_APPLIED'
                WHEN 'lift' THEN 'ACCOUNT_RESTRICTION_LIFTED' ELSE 'ACCOUNT_RESTRICTION_REVIEW_REQUESTED' END);
    END IF;
    RETURN restriction;
END;
$operator$;

CREATE FUNCTION public.review_account_restriction_lift(p_account UUID,p_review UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $review$
DECLARE customer UUID; reviewed_kind TEXT;
BEGIN
    SELECT user_id INTO customer FROM public.accounts WHERE id=p_account AND is_active FOR UPDATE;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    UPDATE public.account_restrictions SET lifted_at=clock_timestamp()
    WHERE account_id=p_account AND release_review_id=p_review AND kind IN ('fraud','regulatory')
      AND lifted_at IS NULL AND release_requested_by<>session_user AND imposed_by<>session_user
    RETURNING kind INTO reviewed_kind;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    PERFORM public.record_account_restriction_change(customer,p_account,reviewed_kind,'ACCOUNT_RESTRICTION_LIFTED');
    RETURN TRUE;
END;
$review$;

REVOKE ALL ON FUNCTION public.guard_frozen_account_debit(),
    public.record_account_restriction_change(UUID,UUID,TEXT,TEXT),
    public.set_customer_account_freeze(UUID,UUID,UUID,BOOLEAN),
    public.operate_account_restriction(UUID,TEXT,TEXT,UUID),
    public.review_account_restriction_lift(UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_customer_account_freeze(UUID,UUID,UUID,BOOLEAN) TO fintrans_app;
GRANT EXECUTE ON FUNCTION public.operate_account_restriction(UUID,TEXT,TEXT,UUID) TO fintrans_restriction_operator;
GRANT EXECUTE ON FUNCTION public.review_account_restriction_lift(UUID,UUID) TO fintrans_restriction_reviewer;

COMMIT;
