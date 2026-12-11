\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised portfolio seal migration'; END IF;
END;
$guard$;

ALTER TABLE public.portfolio_closes ADD COLUMN seal_transaction XID8 NOT NULL DEFAULT pg_current_xact_id();

CREATE FUNCTION public.guard_portfolio_close_insert()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp
AS $sealed$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.portfolio_closes c WHERE c.user_id=NEW.user_id AND c.boundary=NEW.boundary
          AND c.seal_transaction=pg_current_xact_id()
    ) THEN RAISE EXCEPTION 'Closing position is sealed' USING ERRCODE='42501'; END IF;
    RETURN NEW;
END;
$sealed$;
REVOKE ALL ON FUNCTION public.guard_portfolio_close_insert() FROM PUBLIC;
CREATE TRIGGER guard_close_insert BEFORE INSERT ON public.portfolio_close_positions
FOR EACH ROW EXECUTE FUNCTION public.guard_portfolio_close_insert();
COMMIT;
