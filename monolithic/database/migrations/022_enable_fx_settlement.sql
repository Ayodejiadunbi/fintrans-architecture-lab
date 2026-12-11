\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test', 'fintrans_rollback_test', 'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised FX settlement migration';
    END IF;
END;
$guard$;

ALTER TABLE public.ledger_accounts
    DROP CONSTRAINT ledger_accounts_account_category_check,
    DROP CONSTRAINT valid_ledger_account_scope,
    DROP CONSTRAINT valid_normal_balance,
    DROP CONSTRAINT valid_system_account_classification,
    ADD CONSTRAINT valid_ledger_account_scope CHECK (
        (account_scope = 'customer' AND account_id IS NOT NULL AND account_category = 'liability')
        OR (account_scope = 'system' AND account_id IS NULL)
    ),
    ADD CONSTRAINT valid_normal_balance CHECK (
        (account_category = 'asset' AND normal_balance = 'debit')
        OR (account_category IN ('liability', 'equity', 'revenue') AND normal_balance = 'credit')
    ),
    ADD CONSTRAINT valid_system_account_classification CHECK (
        (account_scope = 'customer' AND system_account_type IS NULL)
        OR (account_scope = 'system' AND system_account_type IS NOT NULL AND (
            (system_account_type IN ('clearing', 'settlement', 'fx', 'treasury') AND account_category = 'asset')
            OR (system_account_type = 'capital' AND account_category = 'equity')
            OR (system_account_type = 'fx_fee' AND account_category = 'revenue')
        ))
    );

INSERT INTO public.ledger_accounts (
    account_code, account_name, account_category, account_scope, normal_balance, currency, system_account_type
)
SELECT 'SYSTEM_' || upper(a.kind) || '_' || trim(c.code), 'Simulated FX ' || a.kind,
       a.category, 'system', a.normal, c.code, a.kind
FROM public.currencies c
CROSS JOIN (VALUES ('treasury','asset','debit'), ('capital','equity','credit'),
                   ('fx','asset','debit'), ('fx_fee','revenue','credit')) AS a(kind, category, normal)
ON CONFLICT (account_code) DO NOTHING;

CREATE TABLE public.fx_treasury_reserves (
    currency CHAR(3) PRIMARY KEY REFERENCES public.currencies(code),
    available NUMERIC NOT NULL DEFAULT 0 CHECK (available >= 0 AND available < 10000000000000000)
);

INSERT INTO public.fx_treasury_reserves (currency) SELECT code FROM public.currencies;

CREATE TABLE public.fx_operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind TEXT NOT NULL CHECK (kind IN ('funding', 'conversion', 'reversal')),
    actor_id UUID NOT NULL REFERENCES public.users(id),
    customer_id UUID REFERENCES public.users(id),
    idempotency_key UUID NOT NULL,
    quote_id UUID REFERENCES public.fx_quotes(id),
    reversal_of UUID UNIQUE REFERENCES public.fx_operations(id),
    source_account_id UUID REFERENCES public.accounts(id),
    destination_account_id UUID REFERENCES public.accounts(id),
    source_currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    destination_currency CHAR(3) REFERENCES public.currencies(code),
    principal NUMERIC NOT NULL CHECK (principal > 0),
    fee NUMERIC NOT NULL CHECK (fee >= 0),
    total_debit NUMERIC GENERATED ALWAYS AS (principal + fee) STORED,
    destination_credit NUMERIC CHECK (destination_credit > 0),
    rate NUMERIC CHECK (rate > 0),
    completed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (actor_id, kind, idempotency_key),
    CHECK (
        (kind = 'funding' AND customer_id IS NULL AND quote_id IS NULL AND reversal_of IS NULL
         AND source_account_id IS NULL AND destination_account_id IS NULL AND destination_currency IS NULL
         AND fee = 0 AND destination_credit IS NULL AND rate IS NULL)
        OR (kind <> 'funding' AND customer_id IS NOT NULL AND quote_id IS NOT NULL
         AND source_account_id IS NOT NULL AND destination_account_id IS NOT NULL
         AND destination_currency IS NOT NULL AND source_currency <> destination_currency
         AND destination_credit IS NOT NULL AND rate IS NOT NULL
         AND ((kind = 'conversion' AND reversal_of IS NULL) OR (kind = 'reversal' AND reversal_of IS NOT NULL)))
    )
);

CREATE UNIQUE INDEX fx_one_conversion_per_quote ON public.fx_operations (quote_id) WHERE kind = 'conversion';
CREATE INDEX fx_customer_history ON public.fx_operations (customer_id, completed_at DESC, id DESC);

CREATE TABLE public.fx_journals (
    operation_id UUID REFERENCES public.fx_operations(id),
    currency CHAR(3) REFERENCES public.currencies(code),
    PRIMARY KEY (operation_id, currency)
);

CREATE TABLE public.fx_postings (
    operation_id UUID NOT NULL,
    currency CHAR(3) NOT NULL,
    account_id UUID NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('debit', 'credit')),
    amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 10000000000000000),
    PRIMARY KEY (operation_id, currency, account_id, side),
    FOREIGN KEY (operation_id, currency) REFERENCES public.fx_journals(operation_id, currency),
    FOREIGN KEY (account_id, currency) REFERENCES public.ledger_accounts(id, currency)
);

CREATE TABLE public.fx_allowance_consumptions (
    operation_id UUID PRIMARY KEY REFERENCES public.fx_operations(id),
    policy_id UUID NOT NULL REFERENCES public.transaction_limit_policies(id),
    amount NUMERIC NOT NULL CHECK (amount > 0),
    consumed_at TIMESTAMPTZ NOT NULL,
    policy_snapshot JSONB NOT NULL
);

ALTER TABLE public.notifications ADD COLUMN fx_operation_id UUID REFERENCES public.fx_operations(id);
ALTER TABLE public.notifications ADD CONSTRAINT valid_fx_notification_link
    CHECK (fx_operation_id IS NULL OR (notification_type = 'system' AND transaction_id IS NULL));
CREATE UNIQUE INDEX fx_one_notification ON public.notifications (fx_operation_id) WHERE fx_operation_id IS NOT NULL;
-- Existing notification creation retains its original writable columns.
REVOKE INSERT ON public.notifications FROM fintrans_app;
GRANT INSERT (user_id, transaction_id, title, message, notification_type) ON public.notifications TO fintrans_app;

CREATE FUNCTION public.expected_fx_postings(p_operation UUID)
RETURNS TABLE (currency CHAR(3), account_id UUID, side TEXT, amount NUMERIC)
LANGUAGE sql STABLE
SET search_path = pg_catalog, public, pg_temp
AS $postings$
    SELECT lines.currency, a.id,
           CASE WHEN o.kind <> 'reversal' THEN lines.side
                WHEN lines.side = 'debit' THEN 'credit' ELSE 'debit' END,
           lines.amount
    FROM public.fx_operations o
    CROSS JOIN LATERAL (
        VALUES
          (o.source_currency, NULL::UUID, 'treasury', 'debit', o.principal, o.kind = 'funding'),
          (o.source_currency, NULL::UUID, 'capital', 'credit', o.principal, o.kind = 'funding'),
          (o.source_currency, o.source_account_id, NULL, 'debit', o.total_debit, o.kind <> 'funding'),
          (o.source_currency, NULL, 'fx', 'credit', o.principal, o.kind <> 'funding'),
          (o.source_currency, NULL, 'fx_fee', 'credit', o.fee, o.kind <> 'funding' AND o.fee > 0),
          (o.destination_currency, NULL, 'fx', 'debit', o.destination_credit, o.kind <> 'funding'),
          (o.destination_currency, o.destination_account_id, NULL, 'credit', o.destination_credit, o.kind <> 'funding')
    ) AS lines(currency, customer_account, system_type, side, amount, enabled)
    JOIN public.ledger_accounts a ON a.currency = lines.currency AND (
        a.account_id = lines.customer_account OR a.system_account_type = lines.system_type
    )
    WHERE o.id = p_operation AND lines.enabled
$postings$;

CREATE FUNCTION public.verify_fx_operation(p_operation UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $verify$
DECLARE
    o public.fx_operations%ROWTYPE;
    q public.fx_quotes%ROWTYPE;
    original public.fx_operations%ROWTYPE;
    expected_count INTEGER;
BEGIN
    SELECT * INTO STRICT o FROM public.fx_operations WHERE id = p_operation;
    expected_count := CASE WHEN o.kind = 'funding' THEN 2 WHEN o.fee > 0 THEN 5 ELSE 4 END;

    IF (SELECT count(*) FROM public.expected_fx_postings(o.id)) <> expected_count
       OR EXISTS (
           WITH expected AS (SELECT * FROM public.expected_fx_postings(o.id)),
           actual AS (SELECT currency, account_id, side, amount FROM public.fx_postings WHERE operation_id = o.id)
           (SELECT * FROM expected EXCEPT SELECT * FROM actual)
           UNION ALL
           (SELECT * FROM actual EXCEPT SELECT * FROM expected)
       )
       OR (SELECT count(*) FROM public.fx_journals WHERE operation_id = o.id)
          <> (CASE WHEN o.kind = 'funding' THEN 1 ELSE 2 END)
       OR EXISTS (
           SELECT 1 FROM public.fx_postings WHERE operation_id = o.id GROUP BY currency
           HAVING sum(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0
       ) THEN
        RAISE EXCEPTION 'Invalid FX journal or postings' USING ERRCODE = '23514';
    END IF;

    IF o.kind = 'funding' THEN
        RETURN;
    END IF;

    SELECT * INTO STRICT q FROM public.fx_quotes WHERE id = o.quote_id;
    IF ROW(o.customer_id, o.source_currency, o.destination_currency, o.principal, o.fee, o.destination_credit, o.rate)
       IS DISTINCT FROM ROW(q.customer_id, q.source_currency, q.destination_currency, q.principal, q.fee, q.destination_credit, q.rate)
       OR NOT EXISTS (
           SELECT 1 FROM public.notifications WHERE fx_operation_id = o.id AND user_id = o.customer_id
       ) THEN
        RAISE EXCEPTION 'Invalid FX quote or notification linkage' USING ERRCODE = '23514';
    END IF;

    IF o.kind = 'conversion' THEN
        IF o.completed_at >= q.expires_at OR NOT EXISTS (
            SELECT 1 FROM public.fx_quote_claims
            WHERE quote_id = q.id AND claimed_at >= q.created_at AND claimed_at < q.expires_at
        ) OR NOT EXISTS (
            SELECT 1 FROM public.fx_allowance_consumptions c
            JOIN public.transaction_limit_policies p ON p.id = c.policy_id
            WHERE c.operation_id = o.id AND c.amount = o.total_debit
              AND p.service_code = 'CURRENCY_EXCHANGE' AND p.currency = o.source_currency
        ) THEN
            RAISE EXCEPTION 'Missing FX claim or allowance' USING ERRCODE = '23514';
        END IF;
    ELSE
        SELECT * INTO STRICT original FROM public.fx_operations WHERE id = o.reversal_of;
        IF original.kind <> 'conversion' OR
           ROW(o.quote_id, o.source_account_id, o.destination_account_id)
           IS DISTINCT FROM ROW(original.quote_id, original.source_account_id, original.destination_account_id)
           OR EXISTS (SELECT 1 FROM public.fx_allowance_consumptions WHERE operation_id = o.id) THEN
            RAISE EXCEPTION 'Invalid FX reversal linkage' USING ERRCODE = '23514';
        END IF;
    END IF;
END;
$verify$;

CREATE FUNCTION public.write_fx_postings(p_operation UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $write$
BEGIN
    INSERT INTO public.fx_journals (operation_id, currency)
    SELECT DISTINCT p_operation, currency FROM public.expected_fx_postings(p_operation);

    INSERT INTO public.fx_postings (operation_id, currency, account_id, side, amount)
    SELECT p_operation, p.* FROM public.expected_fx_postings(p_operation) AS p;
END;
$write$;

CREATE FUNCTION public.check_fx_journal_at_commit()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $check$
BEGIN
    IF TG_TABLE_NAME = 'fx_operations' THEN
        PERFORM public.verify_fx_operation(NEW.id);
    ELSE
        IF TG_TABLE_NAME = 'fx_postings' THEN
            PERFORM public.validate_currency_precision(NEW.amount, NEW.currency);
        END IF;
        PERFORM public.verify_fx_operation(NEW.operation_id);
    END IF;
    RETURN NULL;
END;
$check$;

CREATE CONSTRAINT TRIGGER verify_fx_operation_at_commit AFTER INSERT ON public.fx_operations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_fx_journal_at_commit();
CREATE CONSTRAINT TRIGGER verify_fx_journal_at_commit AFTER INSERT ON public.fx_journals
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_fx_journal_at_commit();
CREATE CONSTRAINT TRIGGER verify_fx_posting_at_commit AFTER INSERT ON public.fx_postings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_fx_journal_at_commit();

DO $protect$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'fx_operations', 'fx_journals', 'fx_postings', 'fx_allowance_consumptions', 'fx_quote_claims'
    ] LOOP
        EXECUTE format('CREATE TRIGGER fx_immutable BEFORE UPDATE OR DELETE ON public.%I
                        FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification()', t);
        EXECUTE format('CREATE TRIGGER fx_no_truncate BEFORE TRUNCATE ON public.%I
                        FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()', t);
    END LOOP;
END;
$protect$;

CREATE FUNCTION public.consume_fx_allowance(p_operation UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $allowance$
DECLARE
    o public.fx_operations%ROWTYPE;
    profile public.customer_regulatory_profiles%ROWTYPE;
    policy public.transaction_limit_policies%ROWTYPE;
    period TEXT;
    start_date DATE;
    permitted NUMERIC;
    consumed BOOLEAN;
    at_time TIMESTAMPTZ;
BEGIN
    SELECT * INTO STRICT o FROM public.fx_operations WHERE id = p_operation AND kind = 'conversion';
    SELECT * INTO profile FROM public.customer_regulatory_profiles
    WHERE user_id = o.customer_id FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FX customer eligibility denied' USING ERRCODE = 'FX001';
    END IF;

    PERFORM 1 FROM public.countries WHERE code IN (profile.residence_country_code, profile.nationality_country_code)
    ORDER BY code FOR SHARE;
    PERFORM 1 FROM public.regulatory_profiles WHERE country_code = profile.residence_country_code FOR SHARE;
    PERFORM 1 FROM public.financial_services WHERE code = 'CURRENCY_EXCHANGE' FOR SHARE;
    PERFORM 1 FROM public.service_eligibility
    WHERE country_code = profile.residence_country_code AND service_code = 'CURRENCY_EXCHANGE' FOR SHARE;

    SELECT * INTO policy FROM public.transaction_limit_policies
    WHERE country_code = profile.residence_country_code AND service_code = 'CURRENCY_EXCHANGE'
      AND currency = o.source_currency AND risk_level = profile.risk_level AND is_active AND is_simulated
      AND effective_from <= o.completed_at AND (effective_until IS NULL OR effective_until > o.completed_at)
    FOR SHARE;

    IF NOT FOUND OR NOT public.is_customer_service_eligible(o.customer_id, 'CURRENCY_EXCHANGE') THEN
        RAISE EXCEPTION 'FX customer eligibility or policy denied' USING ERRCODE = 'FX001';
    END IF;

    at_time := clock_timestamp();
    IF profile.kyc_expires_at <= at_time OR profile.aml_screened_at <= at_time - INTERVAL '2160 hours'
       OR policy.effective_until <= at_time
       OR NOT EXISTS (
           SELECT 1 FROM public.regulatory_profiles r
           JOIN public.service_eligibility e USING (country_code)
           WHERE r.country_code = profile.residence_country_code AND e.service_code = 'CURRENCY_EXCHANGE'
             AND r.status = 'permitted' AND r.is_simulated AND e.is_allowed
             AND r.effective_from <= at_time AND (r.effective_until IS NULL OR r.effective_until > at_time)
             AND e.effective_from <= at_time AND (e.effective_until IS NULL OR e.effective_until > at_time)
       ) THEN
        RAISE EXCEPTION 'FX customer eligibility or policy expired' USING ERRCODE = 'FX001';
    END IF;
    IF o.total_debit > policy.single_transaction_limit THEN
        RAISE EXCEPTION 'FX allowance exceeded' USING ERRCODE = 'FX007';
    END IF;

    FOREACH period IN ARRAY ARRAY['daily', 'monthly'] LOOP
        start_date := CASE period WHEN 'daily' THEN (o.completed_at AT TIME ZONE 'UTC')::DATE
                      ELSE date_trunc('month', o.completed_at AT TIME ZONE 'UTC')::DATE END;
        permitted := CASE period WHEN 'daily' THEN policy.daily_limit ELSE policy.monthly_limit END;

        INSERT INTO public.customer_transaction_limit_usage (
            user_id, service_code, currency, period_type, period_start, consumed_amount, transaction_count
        ) VALUES (o.customer_id, 'CURRENCY_EXCHANGE', o.source_currency, period, start_date, o.total_debit, 1)
        ON CONFLICT (user_id, service_code, currency, period_type, period_start) DO UPDATE
           SET consumed_amount = customer_transaction_limit_usage.consumed_amount + EXCLUDED.consumed_amount,
               transaction_count = customer_transaction_limit_usage.transaction_count + 1,
               updated_at = o.completed_at
         WHERE customer_transaction_limit_usage.consumed_amount + EXCLUDED.consumed_amount <= permitted
        RETURNING TRUE INTO consumed;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'FX allowance exceeded' USING ERRCODE = 'FX007';
        END IF;
    END LOOP;

    INSERT INTO public.fx_allowance_consumptions (operation_id, policy_id, amount, consumed_at, policy_snapshot)
    VALUES (o.id, policy.id, o.total_debit, o.completed_at, to_jsonb(policy));
END;
$allowance$;

CREATE FUNCTION public.fund_fx_treasury(p_actor UUID, p_currency TEXT, p_amount NUMERIC, p_key UUID)
RETURNS public.fx_operations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fund$
DECLARE o public.fx_operations%ROWTYPE;
BEGIN
    -- Lock an administrator exclusively to serialise this actor's retries.
    PERFORM pg_advisory_xact_lock(hashtextextended('fx-admin:' || p_actor::TEXT, 0));
    PERFORM 1 FROM public.lock_active_administrator(p_actor);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'FX001';
    END IF;
    IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_key IS NULL
       OR p_amount IS NULL OR p_amount <= 0 OR p_amount >= 1000000000000000 THEN
        RAISE EXCEPTION 'Invalid simulated funding' USING ERRCODE = 'FX002';
    END IF;

    SELECT * INTO o FROM public.fx_operations WHERE actor_id = p_actor AND kind = 'funding' AND idempotency_key = p_key;
    IF FOUND THEN
        IF o.source_currency <> p_currency OR o.principal <> p_amount THEN
            RAISE EXCEPTION 'Funding request conflicts with prior request' USING ERRCODE = 'FX004';
        END IF;
        RETURN o;
    END IF;

    PERFORM public.validate_active_currency(p_currency::CHAR(3));
    PERFORM public.validate_currency_precision(p_amount, p_currency::CHAR(3));
    UPDATE public.fx_treasury_reserves SET available = available + p_amount WHERE currency = p_currency;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Missing treasury reserve' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.fx_operations (kind, actor_id, idempotency_key, source_currency, principal, fee)
    VALUES ('funding', p_actor, p_key, p_currency, p_amount, 0) RETURNING * INTO o;
    PERFORM public.write_fx_postings(o.id);
    INSERT INTO public.audit_logs (user_id, action, resource_type, resource_id, details, status)
    VALUES (p_actor, 'FX_SIMULATED_FUNDING', 'fx_operation', o.id,
            jsonb_build_object('currency', p_currency, 'amount', p_amount, 'simulation', TRUE), 'success');
    RETURN o;
END;
$fund$;

CREATE FUNCTION public.convert_fx_quote(
    p_actor UUID, p_quote UUID, p_source UUID, p_destination UUID, p_key UUID
)
RETURNS public.fx_operations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $convert$
DECLARE
    o public.fx_operations%ROWTYPE;
    q public.fx_quotes%ROWTYPE;
    source public.accounts%ROWTYPE;
    destination public.accounts%ROWTYPE;
BEGIN
    IF p_key IS NULL OR p_quote IS NULL OR p_source IS NULL OR p_destination IS NULL OR p_source = p_destination THEN
        RAISE EXCEPTION 'Invalid FX conversion parameters' USING ERRCODE = 'FX002';
    END IF;

    -- Match banking's ordering: lock accounts before locking the customer.
    PERFORM 1 FROM public.accounts WHERE id IN (p_source, p_destination) AND user_id = p_actor
    ORDER BY id FOR UPDATE;
    SELECT * INTO source FROM public.accounts WHERE id = p_source AND user_id = p_actor AND is_active;
    SELECT * INTO destination FROM public.accounts WHERE id = p_destination AND user_id = p_actor AND is_active;
    IF source.id IS NULL OR destination.id IS NULL THEN
        RAISE EXCEPTION 'FX account unavailable' USING ERRCODE = 'FX003';
    END IF;
    PERFORM 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active FOR NO KEY UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer privileges required' USING ERRCODE = 'FX001';
    END IF;

    SELECT * INTO o FROM public.fx_operations WHERE actor_id = p_actor AND kind = 'conversion' AND idempotency_key = p_key;
    IF FOUND THEN
        IF ROW(o.quote_id, o.source_account_id, o.destination_account_id)
           IS DISTINCT FROM ROW(p_quote, p_source, p_destination) THEN
            RAISE EXCEPTION 'Conversion request conflicts with prior request' USING ERRCODE = 'FX004';
        END IF;
        RETURN o;
    END IF;

    SELECT * INTO q FROM public.claim_fx_quote(p_actor, p_quote);
    IF source.currency <> q.source_currency OR destination.currency <> q.destination_currency THEN
        RAISE EXCEPTION 'FX account currencies must match the quote' USING ERRCODE = 'FX002';
    END IF;
    PERFORM 1 FROM public.fx_treasury_reserves WHERE currency IN (q.source_currency, q.destination_currency)
    ORDER BY currency FOR UPDATE;

    -- Recheck against the final execution time after waiting on reserves.
    IF q.expires_at <= clock_timestamp() THEN
        RAISE EXCEPTION 'Quote expired' USING ERRCODE = 'FX003';
    END IF;
    INSERT INTO public.fx_operations (
        kind, actor_id, customer_id, idempotency_key, quote_id, source_account_id, destination_account_id,
        source_currency, destination_currency, principal, fee, destination_credit, rate
    ) VALUES (
        'conversion', p_actor, p_actor, p_key, q.id, p_source, p_destination,
        q.source_currency, q.destination_currency, q.principal, q.fee, q.destination_credit, q.rate
    ) RETURNING * INTO o;

    PERFORM public.consume_fx_allowance(o.id);
    IF source.balance < q.total_debit THEN
        RAISE EXCEPTION 'Insufficient customer balance' USING ERRCODE = 'FX005';
    END IF;
    IF (SELECT available FROM public.fx_treasury_reserves WHERE currency = q.destination_currency)
       < q.destination_credit THEN
        RAISE EXCEPTION 'Insufficient treasury liquidity' USING ERRCODE = 'FX006';
    END IF;
    UPDATE public.accounts SET balance = balance - o.total_debit, updated_at = o.completed_at WHERE id = p_source;
    UPDATE public.accounts SET balance = balance + o.destination_credit, updated_at = o.completed_at WHERE id = p_destination;
    UPDATE public.fx_treasury_reserves SET available = available + o.principal WHERE currency = o.source_currency;
    UPDATE public.fx_treasury_reserves SET available = available - o.destination_credit WHERE currency = o.destination_currency;
    INSERT INTO public.notifications (user_id, fx_operation_id, title, message, notification_type)
    VALUES (p_actor, o.id, 'Currency conversion completed', 'Your simulated currency conversion completed.', 'system');
    PERFORM public.write_fx_postings(o.id);
    RETURN o;
END;
$convert$;

CREATE FUNCTION public.reverse_fx_conversion(p_actor UUID, p_original UUID, p_key UUID, p_reason TEXT)
RETURNS public.fx_operations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $reverse$
DECLARE
    original public.fx_operations%ROWTYPE;
    o public.fx_operations%ROWTYPE;
    source public.accounts%ROWTYPE;
    destination public.accounts%ROWTYPE;
    failure TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('fx-admin:' || p_actor::TEXT, 0));
    PERFORM 1 FROM public.lock_active_administrator(p_actor);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'FX001';
    END IF;
    IF p_original IS NULL OR p_key IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 200 THEN
        RAISE EXCEPTION 'FX reversal requires a reason and idempotency key' USING ERRCODE = 'FX002';
    END IF;
    SELECT * INTO o FROM public.fx_operations WHERE actor_id = p_actor AND kind = 'reversal' AND idempotency_key = p_key;
    IF FOUND THEN
        IF o.reversal_of <> p_original OR NOT EXISTS (
            SELECT 1 FROM public.audit_logs WHERE action = 'FX_REVERSAL' AND resource_id = o.id
              AND details->>'reason' = btrim(p_reason)
        ) THEN
            RAISE EXCEPTION 'Reversal request conflicts with prior request' USING ERRCODE = 'FX004';
        END IF;
        RETURN o;
    END IF;

    SELECT * INTO original FROM public.fx_operations WHERE id = p_original AND kind = 'conversion' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Original conversion unavailable' USING ERRCODE = 'FX003';
    END IF;
    IF EXISTS (SELECT 1 FROM public.fx_operations WHERE reversal_of = original.id) THEN
        RAISE EXCEPTION 'Conversion already reversed' USING ERRCODE = 'FX004';
    END IF;

    PERFORM 1 FROM public.accounts WHERE id IN (original.source_account_id, original.destination_account_id)
    ORDER BY id FOR UPDATE;
    SELECT * INTO STRICT source FROM public.accounts WHERE id = original.source_account_id;
    SELECT * INTO STRICT destination FROM public.accounts WHERE id = original.destination_account_id;
    PERFORM 1 FROM public.fx_treasury_reserves WHERE currency IN (original.source_currency, original.destination_currency)
    ORDER BY currency FOR UPDATE;

    failure := CASE
        WHEN NOT source.is_active OR NOT destination.is_active THEN 'account_unavailable'
        WHEN destination.balance < original.destination_credit THEN 'destination_funds_unrecoverable'
        WHEN (SELECT available FROM public.fx_treasury_reserves WHERE currency = original.source_currency)
              < original.principal THEN 'source_liquidity_unavailable'
    END;
    IF failure IS NOT NULL THEN
        INSERT INTO public.audit_logs (user_id, action, resource_type, resource_id, details, status)
        VALUES (p_actor, 'FX_REVERSAL_EXCEPTION', 'fx_operation', original.id,
                jsonb_build_object('exception', failure, 'request_key', p_key), 'failure');
        -- Commit the operational exception without modifying balances or postings.
        RETURN NULL;
    END IF;

    INSERT INTO public.fx_operations (
        kind, actor_id, customer_id, idempotency_key, quote_id, reversal_of, source_account_id, destination_account_id,
        source_currency, destination_currency, principal, fee, destination_credit, rate
    ) VALUES (
        'reversal', p_actor, original.customer_id, p_key, original.quote_id, original.id,
        original.source_account_id, original.destination_account_id, original.source_currency,
        original.destination_currency, original.principal, original.fee, original.destination_credit, original.rate
    ) RETURNING * INTO o;
    UPDATE public.accounts SET balance = balance + o.total_debit, updated_at = o.completed_at
    WHERE id = o.source_account_id;
    UPDATE public.accounts SET balance = balance - o.destination_credit, updated_at = o.completed_at
    WHERE id = o.destination_account_id;
    UPDATE public.fx_treasury_reserves SET available = available - o.principal WHERE currency = o.source_currency;
    UPDATE public.fx_treasury_reserves SET available = available + o.destination_credit WHERE currency = o.destination_currency;
    INSERT INTO public.audit_logs (user_id, action, resource_type, resource_id, details, status)
    VALUES (p_actor, 'FX_REVERSAL', 'fx_operation', o.id,
            jsonb_build_object('original', original.id, 'reason', btrim(p_reason)), 'success');
    INSERT INTO public.notifications (user_id, fx_operation_id, title, message, notification_type)
    VALUES (o.customer_id, o.id, 'Currency conversion reversed', 'Your original conversion and fee were reversed.', 'system');
    PERFORM public.write_fx_postings(o.id);
    RETURN o;
END;
$reverse$;

CREATE FUNCTION public.get_fx_operations(p_actor UUID, p_operation UUID DEFAULT NULL)
RETURNS SETOF public.fx_operations
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $history$
    SELECT o.* FROM public.fx_operations o
    JOIN public.users u ON u.id = o.customer_id
    WHERE o.customer_id = p_actor AND u.is_active AND u.role = 'customer'
      AND (p_operation IS NULL OR o.id = p_operation)
    ORDER BY o.completed_at DESC, o.id DESC LIMIT 100
$history$;

CREATE FUNCTION public.read_fx_treasury(p_actor UUID)
RETURNS SETOF public.fx_treasury_reserves
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $read$
BEGIN
    PERFORM 1 FROM public.lock_active_administrator(p_actor);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'FX001';
    END IF;
    RETURN QUERY SELECT * FROM public.fx_treasury_reserves ORDER BY currency;
END;
$read$;

ALTER FUNCTION public.check_fx_journal_at_commit() SECURITY DEFINER;
REVOKE ALL ON public.fx_treasury_reserves, public.fx_operations, public.fx_journals,
    public.fx_postings, public.fx_allowance_consumptions FROM PUBLIC, fintrans_app;
REVOKE ALL ON FUNCTION public.expected_fx_postings(UUID), public.verify_fx_operation(UUID),
    public.write_fx_postings(UUID), public.check_fx_journal_at_commit(), public.consume_fx_allowance(UUID),
    public.fund_fx_treasury(UUID, TEXT, NUMERIC, UUID), public.convert_fx_quote(UUID, UUID, UUID, UUID, UUID),
    public.reverse_fx_conversion(UUID, UUID, UUID, TEXT), public.get_fx_operations(UUID, UUID),
    public.read_fx_treasury(UUID) FROM PUBLIC, fintrans_app;
-- Provision a distinct LOGIN that inherits this narrow role outside the migration.
DO $role$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fintrans_fx_admin') THEN
        CREATE ROLE fintrans_fx_admin NOLOGIN;
    END IF;
    IF pg_has_role('fintrans_app', 'fintrans_fx_admin', 'MEMBER') THEN
        RAISE EXCEPTION 'Application must not inherit FX administrative permissions';
    END IF;
END;
$role$;

REVOKE EXECUTE ON FUNCTION public.configure_fx_pair(UUID, TEXT, TEXT, BOOLEAN),
    public.publish_fx_rate(UUID, UUID, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ) FROM fintrans_app;
GRANT EXECUTE ON FUNCTION public.configure_fx_pair(UUID, TEXT, TEXT, BOOLEAN),
    public.publish_fx_rate(UUID, UUID, NUMERIC, NUMERIC, TEXT, TIMESTAMPTZ),
    public.fund_fx_treasury(UUID, TEXT, NUMERIC, UUID),
    public.reverse_fx_conversion(UUID, UUID, UUID, TEXT), public.read_fx_treasury(UUID) TO fintrans_fx_admin;
GRANT EXECUTE ON FUNCTION public.convert_fx_quote(UUID, UUID, UUID, UUID, UUID),
    public.get_fx_operations(UUID, UUID) TO fintrans_app;

COMMIT;
