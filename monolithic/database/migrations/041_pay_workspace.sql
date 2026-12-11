\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised Pay workspace migration'; END IF;
END;
$guard$;

CREATE FUNCTION public.read_pay_workspace(p_actor UUID)
RETURNS TABLE(id UUID,mode TEXT,currency CHAR(3),amount TEXT,status TEXT,participant TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $workspace$
    SELECT h.id,h.mode,h.currency,h.amount,h.status,
        CASE WHEN o.payer_id=p_actor AND m.owner_id=p_actor THEN 'both'
             WHEN o.payer_id=p_actor THEN 'buyer' ELSE 'merchant' END
    FROM public.read_pay_operations(p_actor) h
    JOIN public.pay_operations o ON o.id=h.id
    JOIN public.pay_checkout_intents i ON i.id=o.intent_id
    JOIN public.pay_merchants m ON m.id=i.merchant_id
    WHERE EXISTS(SELECT 1 FROM public.users WHERE id=p_actor AND is_active AND role='customer')
$workspace$;
REVOKE ALL ON FUNCTION public.read_pay_workspace(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_pay_workspace(UUID) TO fintrans_app;
COMMIT;
