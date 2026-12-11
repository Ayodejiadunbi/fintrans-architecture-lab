\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised settled Pay case migration'; END IF;
END;
$guard$;

CREATE TABLE public.settled_pay_cases (
    operation_id UUID PRIMARY KEY REFERENCES public.pay_operations(id),
    opened_by UUID NOT NULL REFERENCES public.users(id),
    opened_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON public.settled_pay_cases FROM PUBLIC,fintrans_app;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.settled_pay_cases
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();
CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.settled_pay_cases
FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate();

CREATE FUNCTION public.open_settled_pay_case(p_actor UUID,p_operation UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $open$
DECLARE buyer UUID;
        merchant UUID;
BEGIN
    SELECT o.payer_id,m.owner_id INTO buyer,merchant
    FROM public.pay_operations o
    JOIN public.pay_checkout_intents i ON i.id=o.intent_id
    JOIN public.pay_merchants m ON m.id=i.merchant_id
    JOIN public.users u ON u.id=p_actor AND u.is_active
    WHERE o.id=p_operation AND p_actor IN(o.payer_id,m.owner_id)
      AND i.mode IN ('protected_purchase','protected_milestone')
    FOR UPDATE OF o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Case unavailable' USING ERRCODE='PD003'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE operation_id=p_operation AND action='settle')
    THEN RAISE EXCEPTION 'Payment is not settled' USING ERRCODE='PD004'; END IF;
    INSERT INTO public.settled_pay_cases(operation_id,opened_by) VALUES(p_operation,p_actor)
    ON CONFLICT (operation_id) DO NOTHING;
    IF NOT FOUND THEN RETURN; END IF;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_SETTLED_PAY_CASE_OPENED','pay_operation',p_operation,'{}','success');
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    SELECT recipient,'Settled payment case opened','A settled protected payment was referred for review. No funds were moved.','system'
    FROM (SELECT buyer AS recipient UNION SELECT merchant) recipients;
END;
$open$;
REVOKE ALL ON FUNCTION public.open_settled_pay_case(UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.open_settled_pay_case(UUID,UUID) TO fintrans_app;
COMMIT;
