\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised Pay evidence migration'; END IF;
END;
$guard$;

CREATE TABLE public.pay_shipment_evidence (
    operation_id UUID PRIMARY KEY REFERENCES public.pay_operations(id),
    merchant_id UUID NOT NULL REFERENCES public.users(id),
    shipment_reference TEXT NOT NULL CHECK (shipment_reference ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$'),
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.pay_shipment_evidence FROM PUBLIC,fintrans_app;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.pay_shipment_evidence
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.pay_shipment_evidence
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate();

CREATE FUNCTION public.submit_pay_shipment_evidence(p_actor UUID,p_operation UUID,p_reference TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $submit$
DECLARE buyer UUID;
        saved TEXT;
BEGIN
    SELECT o.payer_id INTO buyer
    FROM public.pay_operations o
    JOIN public.pay_checkout_intents i ON i.id=o.intent_id
    JOIN public.pay_merchants m ON m.id=i.merchant_id
    JOIN public.users u ON u.id=m.owner_id AND u.is_active
    WHERE o.id=p_operation AND m.owner_id=p_actor AND i.mode IN ('protected_purchase','protected_milestone')
    FOR UPDATE OF o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Shipment unavailable' USING ERRCODE='PD003'; END IF;
    SELECT shipment_reference INTO saved FROM public.pay_shipment_evidence WHERE operation_id=p_operation;
    IF FOUND AND saved=p_reference THEN RETURN; END IF;
    IF FOUND OR EXISTS (SELECT 1 FROM public.pay_dispute_reviews WHERE operation_id=p_operation)
       OR EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE operation_id=p_operation AND action IN ('settle','refund'))
    THEN RAISE EXCEPTION 'Shipment already recorded or case closed' USING ERRCODE='PD004'; END IF;
    INSERT INTO public.pay_shipment_evidence(operation_id,merchant_id,shipment_reference)
    VALUES(p_operation,p_actor,p_reference);
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_PAY_SHIPMENT_SUBMITTED','pay_operation',p_operation,'{}','success');
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES(buyer,'Shipment evidence submitted','The merchant submitted a shipment reference for a protected payment.','system');
END;
$submit$;

CREATE FUNCTION public.read_pay_dispute_queue(p_actor UUID)
RETURNS TABLE(operation_id UUID,capacity TEXT,currency CHAR(3),amount TEXT,outcome TEXT,shipment_reference TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $queue$
DECLARE assigned TEXT;
BEGIN
    SELECT a.capacity INTO assigned FROM public.pay_dispute_authorities a
    JOIN public.users u ON u.id=a.user_id AND u.is_active AND u.role='admin'
    WHERE a.user_id=p_actor;
    IF NOT FOUND THEN RAISE EXCEPTION 'Queue unavailable' USING ERRCODE='PD003'; END IF;
    RETURN QUERY
    SELECT d.operation_id,assigned,i.currency,i.amount::TEXT,r.outcome,e.shipment_reference
    FROM public.pay_disputes d
    JOIN public.pay_operations o ON o.id=d.operation_id
    JOIN public.pay_checkout_intents i ON i.id=o.intent_id
    JOIN public.pay_merchants m ON m.id=i.merchant_id
    LEFT JOIN public.pay_dispute_reviews r ON r.operation_id=d.operation_id
    LEFT JOIN public.pay_dispute_approvals a ON a.operation_id=d.operation_id
    LEFT JOIN public.pay_shipment_evidence e ON e.operation_id=d.operation_id
    WHERE a.operation_id IS NULL AND p_actor NOT IN(o.payer_id,m.owner_id)
      AND ((assigned='reviewer' AND r.operation_id IS NULL)
           OR (assigned='approver' AND r.reviewer_id<>p_actor))
    ORDER BY d.opened_at,d.operation_id LIMIT 50;
END;
$queue$;
REVOKE ALL ON FUNCTION public.submit_pay_shipment_evidence(UUID,UUID,TEXT),public.read_pay_dispute_queue(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_pay_shipment_evidence(UUID,UUID,TEXT),public.read_pay_dispute_queue(UUID) TO fintrans_app;
COMMIT;
