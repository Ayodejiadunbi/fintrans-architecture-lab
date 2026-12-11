\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test', 'fintrans_rollback_test', 'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised Connect funding migration';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fintrans_connect_confirm') THEN
        CREATE ROLE fintrans_connect_confirm NOLOGIN;
    END IF;
    IF pg_has_role('fintrans_app', 'fintrans_connect_confirm', 'MEMBER') THEN
        RAISE EXCEPTION 'Application may not inherit provider confirmation authority';
    END IF;
END;
$guard$;

CREATE TABLE public.connect_funding_methods (
    country VARCHAR(2) NOT NULL,
    currency CHAR(3) NOT NULL,
    method TEXT NOT NULL CHECK (method IN ('fintrans_banking', 'domestic_bank', 'apple_pay', 'google_pay')),
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    is_simulated BOOLEAN NOT NULL DEFAULT TRUE CHECK (is_simulated),
    PRIMARY KEY (country, currency, method),
    FOREIGN KEY (country, currency) REFERENCES public.country_currencies(country_code, currency_code)
);

CREATE TABLE public.connect_funding_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    account_id UUID NOT NULL REFERENCES public.accounts(id),
    source_account_id UUID REFERENCES public.accounts(id),
    request_key UUID NOT NULL,
    country VARCHAR(2) NOT NULL,
    currency CHAR(3) NOT NULL,
    method TEXT NOT NULL,
    amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 1000000000000000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (owner_id, request_key),
    FOREIGN KEY (country, currency, method) REFERENCES public.connect_funding_methods,
    CHECK ((method = 'fintrans_banking') = (source_account_id IS NOT NULL)),
    CHECK (source_account_id <> account_id)
);

CREATE TABLE public.connect_provider_events (
    method TEXT NOT NULL CHECK (method IN ('domestic_bank', 'apple_pay', 'google_pay')),
    event_id UUID NOT NULL,
    intent_id UUID UNIQUE NOT NULL REFERENCES public.connect_funding_intents(id),
    outcome TEXT NOT NULL CHECK (outcome IN ('confirmed', 'failed')),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (method, event_id)
);

CREATE TRIGGER connect_intent_immutable BEFORE UPDATE OR DELETE ON public.connect_funding_intents
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();
CREATE TRIGGER connect_event_immutable BEFORE UPDATE OR DELETE ON public.connect_provider_events
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE FUNCTION public.create_connect_funding_intent(
    p_actor UUID, p_account UUID, p_source UUID, p_method TEXT, p_amount NUMERIC, p_key UUID
)
RETURNS public.connect_funding_intents
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $intent$
DECLARE
    i public.connect_funding_intents;
    a public.accounts;
    country_code VARCHAR(2);
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable' USING ERRCODE = 'CF001'; END IF;
    IF p_amount IS NULL OR p_amount <= 0 OR p_amount >= 1000000000000000 OR p_key IS NULL
       OR p_method NOT IN ('fintrans_banking', 'domestic_bank', 'apple_pay', 'google_pay')
       OR (p_method = 'fintrans_banking') IS DISTINCT FROM (p_source IS NOT NULL)
       OR p_source = p_account THEN
        RAISE EXCEPTION 'Invalid funding request' USING ERRCODE = 'CF002';
    END IF;
    SELECT * INTO i FROM public.connect_funding_intents WHERE owner_id = p_actor AND request_key = p_key;
    IF FOUND THEN
        IF ROW(i.account_id,i.source_account_id,i.method,i.amount) IS DISTINCT FROM ROW(p_account,p_source,p_method,p_amount) THEN
            RAISE EXCEPTION 'Idempotency conflict' USING ERRCODE = 'CF004';
        END IF;
        RETURN i;
    END IF;
    SELECT * INTO a FROM public.accounts WHERE id = p_account AND user_id = p_actor AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Funding account unavailable' USING ERRCODE = 'CF003'; END IF;
    IF p_source IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.accounts WHERE id = p_source AND user_id = p_actor AND is_active AND currency = a.currency
    ) THEN
        RAISE EXCEPTION 'Funding account unavailable' USING ERRCODE = 'CF003';
    END IF;
    SELECT residence_country_code INTO country_code FROM public.customer_regulatory_profiles WHERE user_id = p_actor;
    IF NOT public.is_customer_service_eligible(p_actor, 'DEPOSIT') OR NOT EXISTS (
        SELECT 1 FROM public.connect_funding_methods m
        WHERE m.country = country_code AND m.currency = a.currency AND m.method = p_method AND m.is_active
    ) THEN
        RAISE EXCEPTION 'Funding method unavailable' USING ERRCODE = 'CF001';
    END IF;
    PERFORM public.validate_active_currency(a.currency);
    PERFORM public.validate_currency_precision(p_amount, a.currency);
    INSERT INTO public.connect_funding_intents (owner_id, account_id, source_account_id, request_key, country, currency, method, amount)
    VALUES (p_actor, p_account, p_source, p_key, country_code, a.currency, p_method, p_amount) RETURNING * INTO i;
    RETURN i;
END;
$intent$;

CREATE FUNCTION public.get_connect_funding_intent(p_actor UUID, p_intent UUID)
RETURNS TABLE (id UUID, method TEXT, amount TEXT, currency TEXT, status TEXT)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $read$
    SELECT i.id, i.method, i.amount::TEXT, trim(i.currency),
           CASE e.outcome WHEN 'confirmed' THEN 'confirmed_unposted'
                          WHEN 'failed' THEN 'failed' ELSE 'awaiting_confirmation' END
    FROM public.connect_funding_intents i JOIN public.users u ON u.id = i.owner_id
    LEFT JOIN public.connect_provider_events e ON e.intent_id = i.id
    WHERE i.id = p_intent AND i.owner_id = p_actor AND u.is_active AND u.role = 'customer'
$read$;

CREATE FUNCTION public.record_connect_provider_event(
    p_method TEXT, p_event UUID, p_intent UUID, p_amount NUMERIC, p_currency TEXT, p_outcome TEXT
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $event$
DECLARE
    i public.connect_funding_intents;
    e public.connect_provider_events;
BEGIN
    SELECT * INTO i FROM public.connect_funding_intents WHERE id = p_intent FOR UPDATE;
    IF NOT FOUND OR i.method IS DISTINCT FROM p_method OR i.amount IS DISTINCT FROM p_amount
       OR trim(i.currency) IS DISTINCT FROM p_currency OR p_method = 'fintrans_banking' THEN
        RAISE EXCEPTION 'Provider event does not match the funding intent' USING ERRCODE = 'CF003';
    END IF;
    INSERT INTO public.connect_provider_events (method, event_id, intent_id, outcome)
    VALUES (p_method, p_event, i.id, p_outcome) ON CONFLICT DO NOTHING;
    SELECT * INTO e FROM public.connect_provider_events WHERE intent_id = i.id;
    IF NOT FOUND OR e.event_id IS DISTINCT FROM p_event OR e.outcome IS DISTINCT FROM p_outcome THEN
        RAISE EXCEPTION 'Provider event conflicts with recorded confirmation' USING ERRCODE = 'CF004';
    END IF;
    RETURN e.intent_id;
END;
$event$;

REVOKE ALL ON public.connect_funding_methods, public.connect_funding_intents, public.connect_provider_events FROM PUBLIC, fintrans_app;
REVOKE ALL ON FUNCTION public.create_connect_funding_intent(UUID,UUID,UUID,TEXT,NUMERIC,UUID),
    public.get_connect_funding_intent(UUID,UUID), public.record_connect_provider_event(TEXT,UUID,UUID,NUMERIC,TEXT,TEXT) FROM PUBLIC, fintrans_app;
GRANT EXECUTE ON FUNCTION public.create_connect_funding_intent(UUID,UUID,UUID,TEXT,NUMERIC,UUID),
    public.get_connect_funding_intent(UUID,UUID) TO fintrans_app;
GRANT EXECUTE ON FUNCTION public.record_connect_provider_event(TEXT,UUID,UUID,NUMERIC,TEXT,TEXT) TO fintrans_connect_confirm;

COMMIT;
