\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised portfolio migration'; END IF;
END;
$guard$;

CREATE TABLE public.portfolio_closes (
    user_id UUID NOT NULL REFERENCES public.users(id),
    boundary TIMESTAMPTZ NOT NULL,
    ledger_evidence_sha256 TEXT NOT NULL CHECK(ledger_evidence_sha256 ~ '^[a-f0-9]{64}$'),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(user_id,boundary),
    CHECK (isfinite(boundary) AND boundary=date_trunc('month',boundary,'UTC') AND boundary<=recorded_at)
);
CREATE TABLE public.portfolio_close_positions (
    user_id UUID NOT NULL,
    boundary TIMESTAMPTZ NOT NULL,
    currency VARCHAR(3) NOT NULL REFERENCES public.currencies(code),
    booked NUMERIC NOT NULL CHECK(booked>=0),
    restricted NUMERIC NOT NULL CHECK(restricted BETWEEN 0 AND booked),
    protected NUMERIC NOT NULL CHECK(protected>=0),
    merchant_payable NUMERIC NOT NULL CHECK(merchant_payable>=0),
    PRIMARY KEY(user_id,boundary,currency),
    FOREIGN KEY(user_id,boundary) REFERENCES public.portfolio_closes(user_id,boundary)
);

DO $immutable$
DECLARE table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['portfolio_closes','portfolio_close_positions'] LOOP
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, fintrans_app',table_name);
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification()',table_name);
        EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()',table_name);
    END LOOP;
END;
$immutable$;

-- Only the database owner can seal a position independently reconciled to a closing ledger cut.
CREATE FUNCTION public.seal_portfolio_close(p_user UUID,p_boundary TIMESTAMPTZ,p_evidence TEXT,p_positions JSONB)
RETURNS VOID LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp
AS $seal$
BEGIN
    IF jsonb_typeof(p_positions) IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'Closing positions must be an array' USING ERRCODE='22023'; END IF;
    INSERT INTO public.portfolio_closes(user_id,boundary,ledger_evidence_sha256)
    VALUES(p_user,p_boundary,p_evidence);
    INSERT INTO public.portfolio_close_positions
    SELECT p_user,p_boundary,currency,booked,restricted,protected,merchant_payable
    FROM jsonb_to_recordset(p_positions) AS v(currency TEXT,booked NUMERIC,
        restricted NUMERIC,protected NUMERIC,merchant_payable NUMERIC);
END;
$seal$;
REVOKE ALL ON FUNCTION public.seal_portfolio_close(UUID,TIMESTAMPTZ,TEXT,JSONB) FROM PUBLIC,fintrans_app;

CREATE FUNCTION public.portfolio_rate(p_source TEXT,p_target TEXT,p_at TIMESTAMPTZ,p_historical BOOLEAN)
RETURNS TABLE(rate NUMERIC,version_id UUID,published_at TIMESTAMPTZ,valid_until TIMESTAMPTZ,direction TEXT)
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp
AS $rates$
    SELECT CASE WHEN f.source_currency=p_source THEN v.rate ELSE 1::NUMERIC(40,24)/v.rate END,
        v.id,v.published_at,v.valid_until,
        CASE WHEN f.source_currency=p_source THEN 'direct' ELSE 'inverse' END
    FROM public.fx_currency_pairs f
    CROSS JOIN LATERAL (
        SELECT r.* FROM public.fx_rate_versions r WHERE r.pair_id=f.id
            AND CASE WHEN p_historical THEN r.published_at<p_at ELSE r.published_at<=p_at END
        ORDER BY r.version DESC LIMIT 1
    ) v
    WHERE (p_historical OR f.is_active) AND p_source<>p_target
        AND CASE WHEN p_historical THEN v.valid_until>=p_at ELSE v.valid_until>p_at END
        AND ((f.source_currency=p_source AND f.destination_currency=p_target)
          OR (f.destination_currency=p_source AND f.source_currency=p_target))
    ORDER BY (f.source_currency=p_source) DESC LIMIT 1
$rates$;
REVOKE ALL ON FUNCTION public.portfolio_rate(TEXT,TEXT,TIMESTAMPTZ,BOOLEAN) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.dashboard_portfolio(p_user UUID,p_currency TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $portfolio$
DECLARE places SMALLINT; observed_at TIMESTAMPTZ := statement_timestamp();
    cutoff TIMESTAMPTZ := date_trunc('month',observed_at,'UTC');
    current_value JSONB; close_value JSONB; difference NUMERIC; prior NUMERIC;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user AND is_active)
    THEN RAISE EXCEPTION 'Dashboard unavailable' USING ERRCODE='42501'; END IF;
    SELECT decimal_places INTO places FROM public.currencies WHERE code=p_currency AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Unsupported reporting currency' USING ERRCODE='22023'; END IF;

    WITH claims AS (
        SELECT o.payer_id,m.owner_id AS merchant, capture.currency,capture.amount,
               holding.system_account_type='protected_hold' AND release.operation_id IS NULL AS conditional
        FROM public.pay_operations o
        JOIN public.pay_checkout_intents i ON i.id=o.intent_id
        JOIN public.pay_merchants m ON m.id=i.merchant_id
        JOIN public.pay_postings capture ON capture.operation_id=o.id AND capture.stage='capture'
        JOIN public.ledger_accounts holding ON holding.id=capture.credit_account
        LEFT JOIN public.pay_postings release ON release.operation_id=o.id AND release.stage='release'
        WHERE (o.payer_id=p_user OR m.owner_id=p_user)
          AND NOT EXISTS(SELECT 1 FROM public.pay_postings final
              WHERE final.operation_id=o.id AND final.stage IN ('settle','refund'))
    ), components AS (
        SELECT a.currency, a.balance AS booked,
            CASE WHEN a.is_active AND a.outgoing_restriction_count=0 THEN a.balance ELSE 0 END AS available,
            0::NUMERIC AS protected,0::NUMERIC AS payable,0::NUMERIC AS pending
        FROM public.accounts a WHERE a.user_id=p_user
        UNION ALL
        SELECT currency,0,0,CASE WHEN conditional AND payer_id=p_user THEN amount ELSE 0 END,
            CASE WHEN NOT conditional AND merchant=p_user THEN amount ELSE 0 END,
            CASE WHEN conditional AND merchant=p_user THEN amount ELSE 0 END
        FROM claims
    ), grouped AS (
        SELECT currency,sum(booked) AS booked,sum(available) AS available,sum(protected) AS protected,
            sum(payable) AS payable,sum(pending) AS pending FROM components GROUP BY currency
    ), valued AS (
        SELECT g.*,CASE WHEN g.currency=p_currency THEN 1::NUMERIC ELSE r.rate END AS rate,
            r.version_id,r.published_at,r.valid_until,r.direction
        FROM grouped g LEFT JOIN LATERAL public.portfolio_rate(g.currency,p_currency,observed_at,FALSE) r ON TRUE
    ) SELECT jsonb_build_object(
        'reporting_currency',p_currency,'valued_at',observed_at,'scope','attributable_financial_position',
        'status',CASE WHEN count(*) FILTER(WHERE booked+protected+payable<>0 AND rate IS NULL)>0 THEN 'missing_rate' ELSE 'valued' END,
        'attributable_total',CASE WHEN count(*) FILTER(WHERE booked+protected+payable<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum((booked+protected+payable)*rate),0),places)::TEXT END,
        'booked_total',CASE WHEN count(*) FILTER(WHERE booked<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(booked*rate),0),places)::TEXT END,
        'available_total',CASE WHEN count(*) FILTER(WHERE available<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(available*rate),0),places)::TEXT END,
        'protected_total',CASE WHEN count(*) FILTER(WHERE protected<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(protected*rate),0),places)::TEXT END,
        'merchant_payable_total',CASE WHEN count(*) FILTER(WHERE payable<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(payable*rate),0),places)::TEXT END,
        'pending_merchant_total',CASE WHEN count(*) FILTER(WHERE pending<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(pending*rate),0),places)::TEXT END,
        'holdings',coalesce(jsonb_agg(jsonb_build_object('currency',currency,'booked',booked::TEXT,
            'available',available::TEXT,'restricted',(booked-available)::TEXT,'protected',protected::TEXT,
            'merchant_payable',payable::TEXT,'pending_merchant',pending::TEXT,'rate',rate::TEXT,
            'rate_version_id',version_id,'rate_published_at',published_at,
            'rate_valid_until',valid_until,'rate_direction',direction) ORDER BY currency),'[]'::JSONB)
    ) INTO current_value FROM valued;

    IF NOT EXISTS (SELECT 1 FROM public.portfolio_closes WHERE user_id=p_user AND boundary=cutoff) THEN
        RETURN current_value || jsonb_build_object('historical_change',NULL,'history_status','missing_close');
    END IF;
    WITH closing AS (
        SELECT c.currency,c.booked+c.protected+c.merchant_payable AS attributed,
            CASE WHEN c.currency=p_currency THEN 1::NUMERIC ELSE r.rate END AS rate,
            r.version_id,r.published_at,r.valid_until,r.direction
        FROM public.portfolio_close_positions c
        LEFT JOIN LATERAL public.portfolio_rate(c.currency,p_currency,cutoff,TRUE) r ON TRUE
        WHERE c.user_id=p_user AND c.boundary=cutoff
    ) SELECT jsonb_build_object('boundary',cutoff,'reporting_currency',p_currency,
        'total',CASE WHEN count(*) FILTER(WHERE attributed<>0 AND rate IS NULL)=0
            THEN public.fx_round_half_even(coalesce(sum(attributed*rate),0),places)::TEXT END,
        'rates',coalesce(jsonb_agg(jsonb_build_object('currency',currency,'rate',rate::TEXT,
            'rate_version_id',version_id,'published_at',published_at,'valid_until',valid_until,'direction',direction)
            ORDER BY currency),'[]'::JSONB)
    ) INTO close_value FROM closing;
    prior := (close_value->>'total')::NUMERIC;
    difference := (current_value->>'attributable_total')::NUMERIC-prior;
    RETURN current_value || jsonb_build_object('closing_position',close_value,
        'history_status',CASE WHEN difference IS NULL THEN 'missing_rate' ELSE 'valued' END,
        'historical_change',CASE WHEN difference IS NOT NULL THEN jsonb_build_object(
            'absolute',difference::TEXT,
            'percentage',CASE WHEN prior<>0 THEN public.fx_round_half_even(100*difference/prior,2::SMALLINT)::TEXT END,
            'basis','portfolio_balance_change','movement_breakdown',NULL) END);
END;
$portfolio$;
COMMIT;
