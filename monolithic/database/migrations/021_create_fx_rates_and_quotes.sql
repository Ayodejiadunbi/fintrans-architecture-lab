\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test', 'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised FX migration environment';
    END IF;
END;
$guard$;

CREATE TABLE public.fx_currency_pairs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    destination_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    is_active BOOLEAN NOT NULL,
    updated_by UUID NOT NULL REFERENCES public.users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (source_currency, destination_currency),
    CHECK (source_currency <> destination_currency)
);

CREATE TABLE public.fx_rate_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pair_id UUID NOT NULL REFERENCES public.fx_currency_pairs(id),
    version INTEGER NOT NULL CHECK (version > 0),
    rate NUMERIC NOT NULL CHECK (rate > 0 AND rate <= 1000000000000 AND scale(rate) <= 18),
    source_fee NUMERIC NOT NULL CHECK (source_fee >= 0 AND source_fee < 1000000000000000),
    source_reference TEXT NOT NULL CHECK (length(btrim(source_reference)) BETWEEN 1 AND 120),
    published_by UUID NOT NULL REFERENCES public.users(id),
    published_at TIMESTAMPTZ NOT NULL,
    valid_until TIMESTAMPTZ NOT NULL,
    UNIQUE (pair_id, version),
    CHECK (isfinite(valid_until) AND valid_until > published_at)
);

CREATE TABLE public.fx_quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES public.users(id),
    idempotency_key UUID NOT NULL,
    rate_version_id UUID NOT NULL REFERENCES public.fx_rate_versions(id),
    source_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    destination_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    principal NUMERIC NOT NULL CHECK (principal > 0),
    fee NUMERIC NOT NULL CHECK (fee >= 0),
    total_debit NUMERIC NOT NULL CHECK (total_debit = principal + fee),
    rate NUMERIC NOT NULL CHECK (rate > 0),
    destination_precision SMALLINT NOT NULL CHECK (destination_precision BETWEEN 0 AND 3),
    unrounded_credit NUMERIC NOT NULL CHECK (unrounded_credit = principal * rate),
    destination_credit NUMERIC NOT NULL CHECK (destination_credit > 0),
    rounding_difference NUMERIC NOT NULL CHECK (rounding_difference = destination_credit - unrounded_credit),
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at),
    UNIQUE (customer_id, idempotency_key)
);

-- Internal replay barrier for a future atomic conversion.
CREATE TABLE public.fx_quote_claims (
    quote_id UUID PRIMARY KEY REFERENCES public.fx_quotes(id),
    claimed_at TIMESTAMPTZ NOT NULL
);

CREATE TRIGGER protect_fx_rate_versions
BEFORE UPDATE OR DELETE ON public.fx_rate_versions
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE TRIGGER protect_fx_quotes
BEFORE UPDATE OR DELETE ON public.fx_quotes
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

-- Work with non-negative magnitudes and restore the sign. Exactly halfway,
-- retain the truncated integer only when it is even.
CREATE FUNCTION public.fx_round_half_even(p_amount NUMERIC, p_places SMALLINT)
RETURNS NUMERIC
LANGUAGE sql IMMUTABLE STRICT
SET search_path = pg_catalog, pg_temp
AS $round$
    WITH shifted AS (
        SELECT abs(p_amount) * power(10::NUMERIC, p_places) AS magnitude,
               power(10::NUMERIC, -p_places) AS inverse_factor
    )
    SELECT round(sign(p_amount) * (
        trunc(magnitude) + CASE
            WHEN magnitude - trunc(magnitude) > 0.5
              OR (magnitude - trunc(magnitude) = 0.5 AND mod(trunc(magnitude), 2) = 1)
            THEN 1 ELSE 0 END
    ) * inverse_factor, p_places)
    FROM shifted
$round$;

CREATE FUNCTION public.configure_fx_pair(
    p_actor UUID, p_source TEXT, p_destination TEXT, p_active BOOLEAN
)
RETURNS public.fx_currency_pairs
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $pair$
DECLARE v_pair public.fx_currency_pairs%ROWTYPE;
BEGIN
    PERFORM 1 FROM public.lock_active_administrator(p_actor);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'FX001';
    END IF;
    IF p_source IS NULL OR p_destination IS NULL OR p_active IS NULL
       OR p_source !~ '^[A-Z]{3}$' OR p_destination !~ '^[A-Z]{3}$'
       OR p_source = p_destination THEN
        RAISE EXCEPTION 'Invalid currency pair' USING ERRCODE = 'FX002';
    END IF;
    INSERT INTO public.fx_currency_pairs (
        source_currency, destination_currency, is_active, updated_by
    ) VALUES (p_source, p_destination, p_active, p_actor)
    ON CONFLICT (source_currency, destination_currency) DO UPDATE
       SET is_active = EXCLUDED.is_active, updated_by = EXCLUDED.updated_by,
           updated_at = clock_timestamp()
    RETURNING * INTO v_pair;
    RETURN v_pair;
END;
$pair$;

CREATE FUNCTION public.publish_fx_rate(
    p_actor UUID, p_pair UUID, p_rate NUMERIC, p_fee NUMERIC,
    p_reference TEXT, p_valid_until TIMESTAMPTZ
)
RETURNS public.fx_rate_versions
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $publish$
DECLARE
    v_pair public.fx_currency_pairs%ROWTYPE;
    v_rate public.fx_rate_versions%ROWTYPE;
    v_now TIMESTAMPTZ;
BEGIN
    PERFORM 1 FROM public.lock_active_administrator(p_actor);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'FX001';
    END IF;
    SELECT * INTO v_pair FROM public.fx_currency_pairs WHERE id = p_pair FOR UPDATE;
    IF NOT FOUND OR NOT v_pair.is_active THEN
        RAISE EXCEPTION 'Currency pair unavailable' USING ERRCODE = 'FX003';
    END IF;
    v_now := clock_timestamp();
    IF p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until <= v_now
       OR p_rate IS NULL OR p_fee IS NULL OR p_reference IS NULL THEN
        RAISE EXCEPTION 'Invalid rate input' USING ERRCODE = 'FX002';
    END IF;
    PERFORM public.validate_active_currency(v_pair.source_currency);
    PERFORM public.validate_active_currency(v_pair.destination_currency);
    -- The money validator requires a positive amount. Zero is a valid fee.
    IF p_fee <> 0 THEN
        PERFORM public.validate_currency_precision(p_fee, v_pair.source_currency);
    END IF;
    INSERT INTO public.fx_rate_versions (
        pair_id, version, rate, source_fee, source_reference, published_by, published_at, valid_until
    )
    SELECT p_pair, COALESCE(max(version), 0) + 1, p_rate, p_fee,
           btrim(p_reference), p_actor, v_now, p_valid_until
    FROM public.fx_rate_versions WHERE pair_id = p_pair
    RETURNING * INTO v_rate;
    RETURN v_rate;
END;
$publish$;

CREATE FUNCTION public.create_fx_quote(
    p_actor UUID, p_pair UUID, p_principal NUMERIC, p_key UUID
)
RETURNS public.fx_quotes
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $quote$
DECLARE
    v_pair public.fx_currency_pairs%ROWTYPE;
    v_rate public.fx_rate_versions%ROWTYPE;
    v_quote public.fx_quotes%ROWTYPE;
    v_now TIMESTAMPTZ;
    v_places SMALLINT;
    v_unrounded NUMERIC;
    v_credit NUMERIC;
BEGIN
    -- Serialise idempotent requests for this customer, including requests
    -- involving separate currency pairs.
    PERFORM 1 FROM public.users
    WHERE id = p_actor AND role = 'customer' AND is_active FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer privileges required' USING ERRCODE = 'FX001';
    END IF;
    IF p_principal IS NULL OR p_principal <= 0 OR p_principal >= 1000000000000000
       OR p_key IS NULL OR p_pair IS NULL THEN
        RAISE EXCEPTION 'Invalid quote input' USING ERRCODE = 'FX002';
    END IF;

    SELECT * INTO v_quote FROM public.fx_quotes
    WHERE customer_id = p_actor AND idempotency_key = p_key;
    IF FOUND THEN
        IF v_quote.principal <> p_principal OR NOT EXISTS (
            SELECT 1 FROM public.fx_rate_versions
            WHERE id = v_quote.rate_version_id AND pair_id = p_pair
        ) THEN
            RAISE EXCEPTION 'Idempotency key already used' USING ERRCODE = 'FX004';
        END IF;
        RETURN v_quote;
    END IF;

    SELECT * INTO v_pair FROM public.fx_currency_pairs WHERE id = p_pair FOR SHARE;
    IF NOT FOUND OR NOT v_pair.is_active THEN
        RAISE EXCEPTION 'Currency pair unavailable' USING ERRCODE = 'FX003';
    END IF;
    SELECT * INTO v_rate FROM public.fx_rate_versions WHERE pair_id = p_pair ORDER BY version DESC LIMIT 1;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Exchange rate unavailable' USING ERRCODE = 'FX003';
    END IF;
    PERFORM public.validate_active_currency(v_pair.source_currency);
    PERFORM public.validate_active_currency(v_pair.destination_currency);
    PERFORM public.validate_currency_precision(p_principal, v_pair.source_currency);
    PERFORM public.validate_currency_precision(p_principal + v_rate.source_fee, v_pair.source_currency);
    SELECT decimal_places INTO STRICT v_places FROM public.currencies WHERE code = v_pair.destination_currency;
    v_unrounded := p_principal * v_rate.rate;
    v_credit := public.fx_round_half_even(v_unrounded, v_places);
    PERFORM public.validate_currency_precision(v_credit, v_pair.destination_currency);
    IF v_credit <= 0 OR v_credit >= 1000000000000000
       OR p_principal + v_rate.source_fee >= 1000000000000000 THEN
        RAISE EXCEPTION 'Quoted amount is outside the supported range' USING ERRCODE = 'FX002';
    END IF;
    -- Take the expiry timestamp after waiting on the currency locks.
    v_now := clock_timestamp();
    IF v_rate.valid_until <= v_now THEN
        RAISE EXCEPTION 'Exchange rate unavailable' USING ERRCODE = 'FX003';
    END IF;
    INSERT INTO public.fx_quotes (
        customer_id, idempotency_key, rate_version_id, source_currency, destination_currency,
        principal, fee, total_debit, rate, destination_precision, unrounded_credit,
        destination_credit, rounding_difference, created_at, expires_at
    ) VALUES (
        p_actor, p_key, v_rate.id, v_pair.source_currency, v_pair.destination_currency,
        p_principal, v_rate.source_fee, p_principal + v_rate.source_fee, v_rate.rate, v_places,
        v_unrounded, v_credit, v_credit - v_unrounded, v_now, LEAST(v_now + INTERVAL '60 seconds', v_rate.valid_until)
    )
    RETURNING * INTO v_quote;
    RETURN v_quote;
END;
$quote$;

CREATE FUNCTION public.get_fx_quote(p_actor UUID, p_quote UUID)
RETURNS SETOF public.fx_quotes
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $get$
    SELECT q.* FROM public.fx_quotes q JOIN public.users u ON u.id = q.customer_id
    WHERE q.id = p_quote AND q.customer_id = p_actor AND u.is_active AND u.role = 'customer'
$get$;

CREATE FUNCTION public.list_active_fx_pairs()
RETURNS TABLE (id UUID, source_currency CHAR(3), destination_currency CHAR(3))
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $list$
    SELECT p.id, p.source_currency, p.destination_currency
    FROM public.fx_currency_pairs p
    JOIN public.currencies source ON source.code = p.source_currency
    JOIN public.currencies destination ON destination.code = p.destination_currency
    WHERE p.is_active AND source.is_active AND destination.is_active
    ORDER BY p.source_currency, p.destination_currency
$list$;

-- The settlement owner must execute this in the same transaction as the
-- eventual ledger postings. The API role has no EXECUTE grant.
CREATE FUNCTION public.claim_fx_quote(p_actor UUID, p_quote UUID)
RETURNS public.fx_quotes
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $claim$
DECLARE
    v_quote public.fx_quotes%ROWTYPE;
    v_now TIMESTAMPTZ;
BEGIN
    SELECT q.* INTO v_quote FROM public.fx_quotes q
    JOIN public.users u ON u.id = q.customer_id
    WHERE q.id = p_quote AND q.customer_id = p_actor AND u.role = 'customer' AND u.is_active
    FOR UPDATE OF q;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Quote unavailable' USING ERRCODE = 'FX003';
    END IF;
    PERFORM 1 FROM public.fx_currency_pairs p
    JOIN public.fx_rate_versions r ON r.pair_id = p.id
    WHERE r.id = v_quote.rate_version_id AND p.is_active
    FOR SHARE OF p;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Currency pair unavailable' USING ERRCODE = 'FX003';
    END IF;
    PERFORM public.validate_active_currency(v_quote.source_currency);
    PERFORM public.validate_active_currency(v_quote.destination_currency);

    v_now := clock_timestamp();
    IF v_quote.expires_at <= v_now THEN
        RAISE EXCEPTION 'Quote expired' USING ERRCODE = 'FX003';
    END IF;
    INSERT INTO public.fx_quote_claims (quote_id, claimed_at) VALUES (v_quote.id, v_now)
    ON CONFLICT (quote_id) DO NOTHING;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Quote already claimed' USING ERRCODE = 'FX004';
    END IF;
    RETURN v_quote;
END;
$claim$;

REVOKE ALL ON public.fx_currency_pairs, public.fx_rate_versions, public.fx_quotes, public.fx_quote_claims FROM PUBLIC, fintrans_app;
REVOKE ALL ON FUNCTION public.fx_round_half_even(NUMERIC, SMALLINT),
    public.configure_fx_pair(UUID, TEXT, TEXT, BOOLEAN),
    public.publish_fx_rate(UUID, UUID, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ),
    public.create_fx_quote(UUID, UUID, NUMERIC, UUID),
    public.get_fx_quote(UUID, UUID), public.list_active_fx_pairs(),
    public.claim_fx_quote(UUID, UUID) FROM PUBLIC, fintrans_app;
GRANT EXECUTE ON FUNCTION public.configure_fx_pair(UUID, TEXT, TEXT, BOOLEAN),
    public.publish_fx_rate(UUID, UUID, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ),
    public.create_fx_quote(UUID, UUID, NUMERIC, UUID),
    public.get_fx_quote(UUID, UUID), public.list_active_fx_pairs() TO fintrans_app;

COMMIT;
