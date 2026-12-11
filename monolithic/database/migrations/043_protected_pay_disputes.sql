\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised Pay dispute migration'; END IF;
END;
$guard$;

CREATE TABLE public.pay_dispute_authorities (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    capacity TEXT NOT NULL CHECK (capacity IN ('reviewer','approver'))
);

CREATE TABLE public.pay_disputes (
    operation_id UUID PRIMARY KEY REFERENCES public.pay_operations(id),
    opened_by UUID NOT NULL REFERENCES public.users(id),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.pay_dispute_reviews (
    operation_id UUID PRIMARY KEY REFERENCES public.pay_disputes(operation_id),
    reviewer_id UUID NOT NULL REFERENCES public.users(id),
    outcome TEXT NOT NULL CHECK (outcome IN ('release','refund')),
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.pay_dispute_approvals (
    operation_id UUID PRIMARY KEY REFERENCES public.pay_dispute_reviews(operation_id),
    approver_id UUID NOT NULL REFERENCES public.users(id),
    approved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

REVOKE ALL ON public.pay_dispute_authorities,public.pay_disputes,public.pay_dispute_reviews,
    public.pay_dispute_approvals FROM PUBLIC,fintrans_app;

DO $immutable$
DECLARE table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['pay_disputes','pay_dispute_reviews','pay_dispute_approvals'] LOOP
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification()',table_name);
        EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()',table_name);
    END LOOP;
END;
$immutable$;

CREATE FUNCTION public.guard_disputed_pay_action()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp
AS $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.pay_disputes WHERE operation_id=NEW.operation_id)
       AND NOT EXISTS (
           SELECT 1 FROM public.pay_dispute_approvals a
           JOIN public.pay_dispute_reviews r USING (operation_id)
           WHERE a.operation_id=NEW.operation_id
             AND (r.outcome=NEW.action OR (r.outcome='release' AND NEW.action='settle'))
       )
    THEN RAISE EXCEPTION 'Payment disputed' USING ERRCODE='PD004'; END IF;
    RETURN NEW;
END;
$guard$;
CREATE TRIGGER guard_disputed_pay_action BEFORE INSERT ON public.pay_operation_actions
FOR EACH ROW EXECUTE FUNCTION public.guard_disputed_pay_action();

CREATE FUNCTION public.process_pay_dispute(p_actor UUID,p_operation UUID,p_step TEXT,p_outcome TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $process$
DECLARE operation public.pay_operations;
        merchant UUID;
        payment_mode TEXT;
        review public.pay_dispute_reviews;
BEGIN
    -- Pay actions lock this same row before attempting any ledger posting.
    SELECT * INTO operation FROM public.pay_operations WHERE id=p_operation FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003'; END IF;
    SELECT m.owner_id,i.mode INTO STRICT merchant,payment_mode
    FROM public.pay_checkout_intents i JOIN public.pay_merchants m ON m.id=i.merchant_id
    WHERE i.id=operation.intent_id;
    IF payment_mode NOT IN ('protected_purchase','protected_milestone') THEN
        RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003';
    END IF;

    IF p_step='open' THEN
        IF p_actor IS DISTINCT FROM operation.payer_id AND p_actor IS DISTINCT FROM merchant THEN
            RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003';
        END IF;
        IF EXISTS (SELECT 1 FROM public.pay_disputes WHERE operation_id=p_operation) THEN RETURN; END IF;
        IF EXISTS (SELECT 1 FROM public.pay_operation_actions
            WHERE operation_id=p_operation AND action IN ('settle','refund')) THEN
            RAISE EXCEPTION 'Payment already final' USING ERRCODE='PD004';
        END IF;
        INSERT INTO public.pay_disputes(operation_id,opened_by) VALUES(p_operation,p_actor);
    ELSIF p_step IN ('review','approve') THEN
        IF p_actor IN (operation.payer_id,merchant) OR NOT EXISTS (
            SELECT 1 FROM public.pay_dispute_authorities a JOIN public.users u ON u.id=a.user_id
            WHERE a.user_id=p_actor AND u.role='admin' AND u.is_active
              AND a.capacity=CASE WHEN p_step='review' THEN 'reviewer' ELSE 'approver' END
        ) OR NOT EXISTS (SELECT 1 FROM public.pay_disputes WHERE operation_id=p_operation) THEN
            RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003';
        END IF;
        SELECT * INTO review FROM public.pay_dispute_reviews WHERE operation_id=p_operation;
        IF p_step='review' THEN
            IF p_outcome IS NULL OR p_outcome NOT IN ('release','refund') THEN
                RAISE EXCEPTION 'Invalid dispute decision' USING ERRCODE='22023';
            END IF;
            IF review.operation_id IS NOT NULL THEN
                IF review.reviewer_id=p_actor AND review.outcome=p_outcome THEN RETURN; END IF;
                RAISE EXCEPTION 'Review already recorded' USING ERRCODE='PD004';
            END IF;
            INSERT INTO public.pay_dispute_reviews(operation_id,reviewer_id,outcome)
            VALUES(p_operation,p_actor,p_outcome);
        ELSE
            IF review.operation_id IS NULL OR review.reviewer_id=p_actor THEN
                RAISE EXCEPTION 'Independent review required' USING ERRCODE='PD003';
            END IF;
            IF EXISTS (SELECT 1 FROM public.pay_dispute_approvals WHERE operation_id=p_operation AND approver_id=p_actor)
            THEN RETURN; END IF;
            IF EXISTS (SELECT 1 FROM public.pay_dispute_approvals WHERE operation_id=p_operation) THEN
                RAISE EXCEPTION 'Approval already recorded' USING ERRCODE='PD004';
            END IF;
            INSERT INTO public.pay_dispute_approvals(operation_id,approver_id) VALUES(p_operation,p_actor);
            IF review.outcome='refund' THEN
                PERFORM public.apply_pay_action(merchant,p_operation,'refund',NULL,NULL);
            ELSIF NOT EXISTS (SELECT 1 FROM public.pay_operation_actions
                WHERE operation_id=p_operation AND action='release') THEN
                PERFORM public.apply_pay_action(operation.payer_id,p_operation,'release',NULL,'DISPUTE-' || p_operation);
            END IF;
        END IF;
    ELSE
        RAISE EXCEPTION 'Invalid dispute action' USING ERRCODE='22023';
    END IF;

    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_PAY_DISPUTE','pay_operation',p_operation,
        jsonb_strip_nulls(jsonb_build_object('step',p_step,'outcome',coalesce(p_outcome,review.outcome))),'success');
    IF p_step IN ('open','approve') THEN
        INSERT INTO public.notifications(user_id,title,message,notification_type)
        SELECT recipient,'Protected payment dispute','A protected payment dispute was updated.','system'
        FROM (SELECT operation.payer_id AS recipient UNION SELECT merchant) recipients;
    END IF;
END;
$process$;
REVOKE ALL ON FUNCTION public.guard_disputed_pay_action(),
    public.process_pay_dispute(UUID,UUID,TEXT,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_pay_dispute(UUID,UUID,TEXT,TEXT) TO fintrans_app;
COMMIT;
