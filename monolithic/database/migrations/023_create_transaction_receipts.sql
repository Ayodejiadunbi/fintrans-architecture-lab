\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test', 'fintrans_rollback_test', 'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised transaction receipt migration';
    END IF;
END;
$guard$;

-- The underlying completed entries and account numbers are immutable.
-- A prefixed operation ID gives each receipt a stable, unique reference.
CREATE FUNCTION public.get_transaction_receipt(p_actor UUID, p_reference TEXT)
RETURNS TABLE (
    reference TEXT, transaction_id UUID, original_receipt TEXT, operation TEXT, status TEXT,
    completed_at TIMESTAMPTZ, source_currency TEXT, destination_currency TEXT, principal TEXT,
    fee TEXT, total_debit TEXT, destination_credit TEXT, rate TEXT,
    source_account TEXT, destination_account TEXT, simulated BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $receipt$
    SELECT 'FT-B-' || t.id, t.id,
           CASE WHEN t.reversal_of_transaction_id IS NOT NULL THEN 'FT-B-' || t.reversal_of_transaction_id END,
           t.transaction_type::TEXT, t.status::TEXT, t.completed_at, trim(t.currency), trim(t.currency),
           t.amount::TEXT, '0', CASE WHEN source.user_id = p_actor THEN t.amount::TEXT END,
           CASE WHEN destination.user_id = p_actor THEN t.amount::TEXT END, NULL::TEXT,
           CASE WHEN source.user_id = p_actor THEN '****' || right(source.account_number, 4) END,
           CASE WHEN destination.user_id = p_actor THEN '****' || right(destination.account_number, 4) END,
           TRUE
    FROM public.transactions t
    LEFT JOIN public.accounts source ON source.id = t.source_account_id
    LEFT JOIN public.accounts destination ON destination.id = t.destination_account_id
    WHERE t.id = CASE WHEN left(p_reference, 5) = 'FT-B-' THEN substr(p_reference, 6)::UUID END
      AND t.status = 'completed' AND (source.user_id = p_actor OR destination.user_id = p_actor)
      AND EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active)
    UNION ALL
    SELECT 'FT-X-' || o.id, o.id,
           CASE WHEN o.reversal_of IS NOT NULL THEN 'FT-X-' || o.reversal_of END,
           'fx_' || o.kind, 'completed', o.completed_at, trim(o.source_currency), trim(o.destination_currency),
           o.principal::TEXT, o.fee::TEXT, o.total_debit::TEXT, o.destination_credit::TEXT, o.rate::TEXT,
           '****' || right(source.account_number, 4), '****' || right(destination.account_number, 4), TRUE
    FROM public.fx_operations o
    JOIN public.accounts source ON source.id = o.source_account_id
    JOIN public.accounts destination ON destination.id = o.destination_account_id
    WHERE o.id = CASE WHEN left(p_reference, 5) = 'FT-X-' THEN substr(p_reference, 6)::UUID END
      AND o.customer_id = p_actor AND o.kind IN ('conversion', 'reversal')
      AND EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active)
$receipt$;

REVOKE ALL ON FUNCTION public.get_transaction_receipt(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_transaction_receipt(UUID, TEXT) TO fintrans_app;

COMMIT;
