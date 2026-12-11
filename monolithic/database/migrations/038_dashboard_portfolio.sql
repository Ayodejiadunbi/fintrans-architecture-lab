\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised dashboard migration'; END IF;
END;
$guard$;

CREATE TABLE public.dashboard_preferences (
    user_id UUID PRIMARY KEY REFERENCES public.users(id),
    reporting_currency VARCHAR(3) NOT NULL REFERENCES public.currencies(code)
);
REVOKE ALL ON public.dashboard_preferences FROM PUBLIC,fintrans_app;

CREATE FUNCTION public.dashboard_currency(p_user UUID,p_currency TEXT DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $preferences$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user AND is_active)
    THEN RAISE EXCEPTION 'Dashboard unavailable' USING ERRCODE='42501'; END IF;
    IF p_currency IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.currencies WHERE code=p_currency AND is_active)
        THEN RAISE EXCEPTION 'Unsupported reporting currency' USING ERRCODE='22023'; END IF;
        INSERT INTO public.dashboard_preferences VALUES(p_user,p_currency)
        ON CONFLICT(user_id) DO UPDATE SET reporting_currency=EXCLUDED.reporting_currency;
        RETURN p_currency;
    END IF;
    RETURN COALESCE((SELECT reporting_currency FROM public.dashboard_preferences WHERE user_id=p_user),'GBP');
END;
$preferences$;

CREATE FUNCTION public.dashboard_portfolio(p_user UUID,p_currency TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $portfolio$
DECLARE places SMALLINT; observed_at TIMESTAMPTZ := statement_timestamp();
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user AND is_active)
    THEN RAISE EXCEPTION 'Dashboard unavailable' USING ERRCODE='42501'; END IF;
    SELECT decimal_places INTO places FROM public.currencies WHERE code=p_currency AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unsupported reporting currency' USING ERRCODE='22023'; END IF;

    RETURN (WITH holdings AS (
        SELECT a.currency, sum(a.balance) AS booked,
            sum(CASE WHEN a.outgoing_restriction_count=0 THEN a.balance ELSE 0 END) AS available
        FROM public.accounts a WHERE a.user_id=p_user AND a.is_active GROUP BY a.currency
    ), valued AS (
        SELECT h.*, r.id AS rate_version_id,r.published_at,r.valid_until,r.direction,
            CASE WHEN h.currency=p_currency THEN 1::NUMERIC ELSE r.rate END AS rate
        FROM holdings h LEFT JOIN LATERAL (
            SELECT v.id,v.published_at,v.valid_until,
                CASE WHEN f.source_currency=h.currency THEN 'direct' ELSE 'inverse' END AS direction,
                CASE WHEN f.source_currency=h.currency THEN v.rate ELSE 1::NUMERIC(40,24)/v.rate END AS rate
            FROM public.fx_currency_pairs f
            CROSS JOIN LATERAL (
                SELECT x.* FROM public.fx_rate_versions x
                WHERE x.pair_id=f.id AND x.published_at<=observed_at ORDER BY x.version DESC LIMIT 1
            ) v
            WHERE f.is_active AND h.currency<>p_currency AND v.valid_until>observed_at
                AND ((f.source_currency=h.currency AND f.destination_currency=p_currency)
                  OR (f.destination_currency=h.currency AND f.source_currency=p_currency))
            ORDER BY (f.source_currency=h.currency) DESC LIMIT 1
        ) r ON TRUE
    ) SELECT jsonb_build_object(
        'reporting_currency',p_currency,'valued_at',observed_at,'scope','active_account_balances',
        'status',CASE WHEN count(*) FILTER(WHERE booked<>0 AND rate IS NULL)>0 THEN 'missing_rate' ELSE 'valued' END,
        'booked_total',CASE WHEN count(*) FILTER(WHERE booked<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(booked*rate),0),places)::TEXT END,
        'available_total',CASE WHEN count(*) FILTER(WHERE available<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(available*rate),0),places)::TEXT END,
        'protected_total',NULL,'historical_change',NULL,
        'holdings',coalesce(jsonb_agg(jsonb_build_object(
            'currency',currency,'booked',booked::TEXT,'available',available::TEXT,
            'restricted',(booked-available)::TEXT,'rate',rate::TEXT,'rate_version_id',rate_version_id,
            'rate_published_at',published_at,'rate_valid_until',valid_until,'rate_direction',direction
        ) ORDER BY currency),'[]'::JSONB)
    ) FROM valued);
END;
$portfolio$;

REVOKE ALL ON FUNCTION public.dashboard_currency(UUID,TEXT),public.dashboard_portfolio(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dashboard_currency(UUID,TEXT),public.dashboard_portfolio(UUID,TEXT) TO fintrans_app;
COMMIT;
