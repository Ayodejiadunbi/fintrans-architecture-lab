\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised Pay dispute workspace migration'; END IF;
END;
$guard$;

CREATE FUNCTION public.read_pay_workspace_with_disputes(p_actor UUID)
RETURNS TABLE(id UUID,mode TEXT,currency CHAR(3),amount TEXT,status TEXT,participant TEXT,dispute_status TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $workspace$
    SELECT h.id,h.mode,h.currency,h.amount,h.status,h.participant,
        CASE WHEN a.operation_id IS NOT NULL THEN 'resolved'
             WHEN d.operation_id IS NOT NULL THEN 'suspended' END
    FROM public.read_pay_workspace(p_actor) h
    LEFT JOIN public.pay_disputes d ON d.operation_id=h.id
    LEFT JOIN public.pay_dispute_approvals a ON a.operation_id=h.id
$workspace$;
REVOKE ALL ON FUNCTION public.read_pay_workspace_with_disputes(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_pay_workspace_with_disputes(UUID) TO fintrans_app;
COMMIT;
