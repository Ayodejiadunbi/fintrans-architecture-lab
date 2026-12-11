\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test', 'fintrans_rollback_test', 'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised remittance quotation migration';
    END IF;
END;
$guard$;

CREATE TABLE public.remittance_corridors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_country VARCHAR(2) NOT NULL,
    destination_country VARCHAR(2) NOT NULL,
    source_currency CHAR(3) NOT NULL,
    destination_currency CHAR(3) NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('bank', 'mobile_money')),
    fee NUMERIC NOT NULL CHECK (fee >= 0 AND fee < 1000000000000),
    delivery_minutes INTEGER NOT NULL CHECK (delivery_minutes > 0),
    policy_reference TEXT NOT NULL CHECK (length(btrim(policy_reference)) BETWEEN 1 AND 120),
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    is_simulated BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_simulated),
    FOREIGN KEY (source_country, source_currency) REFERENCES public.country_currencies,
    FOREIGN KEY (destination_country, destination_currency) REFERENCES public.country_currencies,
    UNIQUE (source_country, destination_country, source_currency, destination_currency, channel),
    CHECK (source_country <> destination_country)
);

CREATE TABLE public.remittance_beneficiaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    display_name TEXT NOT NULL CHECK (length(btrim(display_name)) BETWEEN 1 AND 100),
    destination_country VARCHAR(2) NOT NULL,
    destination_currency CHAR(3) NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('bank', 'mobile_money')),
    simulator_reference TEXT NOT NULL CHECK (simulator_reference ~ '^SIM-[A-Z0-9]{8,40}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    revoked_at TIMESTAMPTZ,
    FOREIGN KEY (destination_country, destination_currency) REFERENCES public.country_currencies
);

CREATE INDEX remittance_beneficiary_owner ON public.remittance_beneficiaries (owner_id, id);

CREATE TABLE public.remittance_quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    request_key UUID NOT NULL,
    corridor_id UUID NOT NULL REFERENCES public.remittance_corridors(id),
    beneficiary_id UUID NOT NULL REFERENCES public.remittance_beneficiaries(id),
    fx_rate_version_id UUID REFERENCES public.fx_rate_versions(id),
    source_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    destination_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    principal NUMERIC NOT NULL CHECK (principal > 0),
    fee NUMERIC NOT NULL CHECK (fee >= 0),
    total_debit NUMERIC GENERATED ALWAYS AS (principal + fee) STORED,
    destination_credit NUMERIC NOT NULL CHECK (destination_credit > 0),
    rate NUMERIC NOT NULL CHECK (rate > 0),
    delivery_minutes INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at),
    UNIQUE (owner_id, request_key)
);

CREATE TRIGGER remittance_quotes_immutable BEFORE UPDATE OR DELETE ON public.remittance_quotes
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE FUNCTION public.add_remittance_beneficiary(
    p_actor UUID, p_name TEXT, p_country TEXT, p_currency TEXT, p_channel TEXT, p_reference TEXT
)
RETURNS public.remittance_beneficiaries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $add$
DECLARE b public.remittance_beneficiaries;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active) THEN
        RAISE EXCEPTION 'Customer unavailable' USING ERRCODE = 'RM001';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.country_currencies cc JOIN public.countries c ON c.code = cc.country_code
        JOIN public.currencies m ON m.code = cc.currency_code
        WHERE cc.country_code = p_country AND cc.currency_code = p_currency AND c.is_active AND m.is_active
    ) THEN
        RAISE EXCEPTION 'Unsupported beneficiary country or currency' USING ERRCODE = 'RM002';
    END IF;

    INSERT INTO public.remittance_beneficiaries (
        owner_id, display_name, destination_country, destination_currency, channel, simulator_reference
    ) VALUES (p_actor, btrim(p_name), p_country, p_currency, p_channel, p_reference) RETURNING * INTO b;
    RETURN b;
END;
$add$;

CREATE FUNCTION public.list_remittance_beneficiaries(p_actor UUID)
RETURNS SETOF public.remittance_beneficiaries
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $list$
    SELECT b.* FROM public.remittance_beneficiaries b JOIN public.users u ON u.id = b.owner_id
    WHERE b.owner_id = p_actor AND b.revoked_at IS NULL AND u.is_active AND u.role = 'customer'
    ORDER BY b.created_at DESC, b.id LIMIT 100
$list$;

CREATE FUNCTION public.revoke_remittance_beneficiary(p_actor UUID, p_beneficiary UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $revoke$
    WITH changed AS (
        UPDATE public.remittance_beneficiaries b SET revoked_at = clock_timestamp()
        WHERE b.id = p_beneficiary AND b.owner_id = p_actor AND b.revoked_at IS NULL
          AND EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active)
        RETURNING b.id
    ) SELECT EXISTS (SELECT 1 FROM changed)
$revoke$;

CREATE FUNCTION public.list_remittance_corridors(p_actor UUID)
RETURNS SETOF public.remittance_corridors
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $list$
    SELECT c.* FROM public.remittance_corridors c
    JOIN public.customer_regulatory_profiles p ON p.residence_country_code = c.source_country
    JOIN public.countries d ON d.code = c.destination_country
    JOIN public.currencies s ON s.code = c.source_currency
    JOIN public.currencies m ON m.code = c.destination_currency
    WHERE p.user_id = p_actor AND c.is_active AND d.is_active AND s.is_active AND m.is_active
      AND public.is_customer_service_eligible(p_actor, 'INTERNATIONAL_TRANSFER')
      AND public.is_country_service_eligible(c.destination_country, 'INTERNATIONAL_TRANSFER')
      AND (c.channel <> 'mobile_money' OR public.is_country_service_eligible(c.destination_country, 'MOBILE_MONEY'))
    ORDER BY c.destination_country, c.destination_currency, c.channel
$list$;

CREATE FUNCTION public.create_remittance_quote(
    p_actor UUID, p_corridor UUID, p_beneficiary UUID, p_principal NUMERIC, p_key UUID
)
RETURNS public.remittance_quotes
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $quote$
DECLARE
    c public.remittance_corridors;
    b public.remittance_beneficiaries;
    q public.remittance_quotes;
    fx public.fx_rate_versions;
    destination_amount NUMERIC;
    destination_places SMALLINT;
    selected_pair_id UUID;
    now_at TIMESTAMPTZ;
    fee_amount NUMERIC;
    maximum NUMERIC;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer unavailable' USING ERRCODE = 'RM001';
    END IF;
    IF p_principal IS NULL OR p_principal <= 0 OR p_principal >= 1000000000000000 OR p_key IS NULL THEN
        RAISE EXCEPTION 'Invalid remittance input' USING ERRCODE = 'RM002';
    END IF;
    SELECT * INTO q FROM public.remittance_quotes WHERE owner_id = p_actor AND request_key = p_key;
    IF FOUND THEN
        IF ROW(q.corridor_id, q.beneficiary_id, q.principal) IS DISTINCT FROM ROW(p_corridor, p_beneficiary, p_principal) THEN
            RAISE EXCEPTION 'Quote request conflict' USING ERRCODE = 'RM004';
        END IF;
        RETURN q;
    END IF;

    SELECT * INTO b FROM public.remittance_beneficiaries
    WHERE id = p_beneficiary AND owner_id = p_actor AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Beneficiary unavailable' USING ERRCODE = 'RM003';
    END IF;
    SELECT * INTO c FROM public.list_remittance_corridors(p_actor) WHERE id = p_corridor;
    IF NOT FOUND OR ROW(c.destination_country, c.destination_currency, c.channel)
       IS DISTINCT FROM ROW(b.destination_country, b.destination_currency, b.channel) THEN
        RAISE EXCEPTION 'Corridor unavailable' USING ERRCODE = 'RM003';
    END IF;

    PERFORM public.validate_currency_precision(p_principal, c.source_currency);
    IF c.fee > 0 THEN PERFORM public.validate_currency_precision(c.fee, c.source_currency); END IF;
    IF c.source_currency <> c.destination_currency THEN
        SELECT id INTO selected_pair_id FROM public.fx_currency_pairs
        WHERE source_currency = c.source_currency AND destination_currency = c.destination_currency AND is_active;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'FX pair unavailable' USING ERRCODE = 'RM003';
        END IF;
        SELECT * INTO fx FROM public.fx_rate_versions WHERE fx_rate_versions.pair_id = selected_pair_id
        ORDER BY version DESC LIMIT 1;
        IF NOT FOUND OR fx.valid_until <= clock_timestamp() THEN
            RAISE EXCEPTION 'FX rate unavailable' USING ERRCODE = 'RM003';
        END IF;
        SELECT decimal_places INTO STRICT destination_places FROM public.currencies WHERE code = c.destination_currency;
        destination_amount := public.fx_round_half_even(p_principal * fx.rate, destination_places);
    END IF;

    now_at := clock_timestamp();
    fee_amount := c.fee + COALESCE(fx.source_fee, 0);
    IF COALESCE(destination_amount, p_principal) <= 0
       OR COALESCE(destination_amount, p_principal) >= 1000000000000000 THEN
        RAISE EXCEPTION 'Destination amount outside supported range' USING ERRCODE = 'RM002';
    END IF;
    PERFORM public.validate_currency_precision(p_principal + fee_amount, c.source_currency);
    SELECT limits.single_transaction_limit INTO maximum
    FROM public.transaction_limit_policies limits
    JOIN public.customer_regulatory_profiles p ON p.user_id = p_actor
    WHERE limits.country_code = c.source_country AND limits.service_code = 'INTERNATIONAL_TRANSFER'
      AND limits.currency = c.source_currency AND limits.risk_level = p.risk_level
      AND limits.is_active AND limits.is_simulated AND limits.effective_from <= now_at
      AND (limits.effective_until IS NULL OR limits.effective_until > now_at);
    IF NOT FOUND OR p_principal + fee_amount > maximum THEN
        RAISE EXCEPTION 'Remittance allowance unavailable' USING ERRCODE = 'RM004';
    END IF;

    INSERT INTO public.remittance_quotes (
        owner_id, request_key, corridor_id, beneficiary_id, fx_rate_version_id, source_currency, destination_currency,
        principal, fee, destination_credit, rate, delivery_minutes, created_at, expires_at
    ) VALUES (
        p_actor, p_key, c.id, b.id, fx.id, c.source_currency, c.destination_currency,
        p_principal, fee_amount, COALESCE(destination_amount, p_principal), COALESCE(fx.rate, 1),
        c.delivery_minutes, now_at, LEAST(now_at + INTERVAL '60 seconds', fx.valid_until)
    ) RETURNING * INTO q;
    RETURN q;
END;
$quote$;

CREATE FUNCTION public.get_remittance_quote(p_actor UUID, p_quote UUID)
RETURNS SETOF public.remittance_quotes
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $read$
    SELECT q.* FROM public.remittance_quotes q JOIN public.users u ON u.id = q.owner_id
    WHERE q.id = p_quote AND q.owner_id = p_actor AND u.role = 'customer' AND u.is_active
$read$;

REVOKE ALL ON public.remittance_corridors, public.remittance_beneficiaries, public.remittance_quotes FROM PUBLIC, fintrans_app;
REVOKE ALL ON FUNCTION public.add_remittance_beneficiary(UUID,TEXT,TEXT,TEXT,TEXT,TEXT),
    public.list_remittance_beneficiaries(UUID), public.revoke_remittance_beneficiary(UUID,UUID),
    public.list_remittance_corridors(UUID), public.create_remittance_quote(UUID,UUID,UUID,NUMERIC,UUID),
    public.get_remittance_quote(UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_remittance_beneficiary(UUID,TEXT,TEXT,TEXT,TEXT,TEXT),
    public.list_remittance_beneficiaries(UUID), public.revoke_remittance_beneficiary(UUID,UUID),
    public.list_remittance_corridors(UUID), public.create_remittance_quote(UUID,UUID,UUID,NUMERIC,UUID),
    public.get_remittance_quote(UUID,UUID) TO fintrans_app;

COMMIT;
