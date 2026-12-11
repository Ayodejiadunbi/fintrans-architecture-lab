\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((
           SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
       )) THEN RAISE EXCEPTION 'Unauthorised remittance settlement migration'; END IF;
END;
$guard$;

ALTER TABLE public.ledger_accounts DROP CONSTRAINT valid_system_account_classification,
    ADD CONSTRAINT valid_system_account_classification CHECK (
      (account_scope = 'customer' AND system_account_type IS NULL)
      OR (account_scope = 'system' AND system_account_type IS NOT NULL AND (
          (system_account_type IN ('clearing','settlement','fx','treasury','remit_position','provider_asset','remit_treasury') AND account_category = 'asset')
          OR (system_account_type = 'capital' AND account_category = 'equity')
          OR (system_account_type IN ('fx_fee','remit_fee') AND account_category = 'revenue')
          OR (system_account_type = 'remit_payable' AND account_category = 'liability')
      ))
    );

INSERT INTO public.ledger_accounts
    (account_code, account_name, account_category, account_scope, normal_balance, currency, system_account_type)
SELECT 'SYSTEM_' || upper(k.kind) || '_' || trim(c.code), 'Simulated ' || k.kind,
       k.category, 'system', k.normal, c.code, k.kind
FROM public.currencies c CROSS JOIN (VALUES
    ('remit_position','asset','debit'),('provider_asset','asset','debit'),('remit_treasury','asset','debit'),
    ('remit_payable','liability','credit'),('remit_fee','revenue','credit')
) AS k(kind,category,normal);

CREATE TABLE public.remittance_payout_reserves (
    currency CHAR(3) PRIMARY KEY REFERENCES public.currencies(code),
    available NUMERIC NOT NULL DEFAULT 0 CHECK (available >= 0 AND available < 10000000000000000)
);
INSERT INTO public.remittance_payout_reserves (currency) SELECT code FROM public.currencies;

CREATE TABLE public.remittance_payout_funding (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id UUID NOT NULL REFERENCES public.users(id),
    request_key UUID NOT NULL,
    currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 1000000000000000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (actor_id,request_key)
);

CREATE TABLE public.remittance_transfers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    quote_id UUID UNIQUE NOT NULL REFERENCES public.remittance_quotes(id),
    source_account_id UUID NOT NULL REFERENCES public.accounts(id),
    request_key UUID NOT NULL,
    policy_id UUID NOT NULL REFERENCES public.transaction_limit_policies(id),
    initiated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(owner_id,request_key)
);

CREATE TABLE public.remittance_outcomes (
    event_id UUID PRIMARY KEY,
    transfer_id UUID UNIQUE NOT NULL REFERENCES public.remittance_transfers(id),
    outcome TEXT NOT NULL CHECK (outcome IN ('paid','failed_refunded')),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE public.connect_funding_settlements (
    intent_id UUID PRIMARY KEY REFERENCES public.connect_funding_intents(id),
    transaction_id UUID UNIQUE NOT NULL REFERENCES public.transactions(id)
);

-- A journal is identified by operation, stage and currency. Lines are
-- derived from immutable source records and compared at commit.
CREATE TABLE public.remittance_postings (
    operation_id UUID NOT NULL,
    stage TEXT NOT NULL CHECK (stage IN ('initiation', 'paid', 'failed_refunded', 'external_funding', 'payout_funding')),
    line SMALLINT NOT NULL,
    currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    account_id UUID NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('debit','credit')),
    amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 10000000000000000),
    PRIMARY KEY(operation_id,stage,line),
    FOREIGN KEY(account_id,currency) REFERENCES public.ledger_accounts(id,currency)
);

CREATE FUNCTION public.expected_remittance_postings(p_id UUID, p_stage TEXT)
RETURNS TABLE (line SMALLINT, currency CHAR(3), account_id UUID, side TEXT, amount NUMERIC)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $lines$
    SELECT v.line::SMALLINT,v.currency,a.id,
           CASE WHEN p_stage <> 'failed_refunded' THEN v.side
                WHEN v.side = 'debit' THEN 'credit' ELSE 'debit' END,v.amount
    FROM public.remittance_transfers t JOIN public.remittance_quotes q ON q.id = t.quote_id
    CROSS JOIN LATERAL (VALUES
      (1,q.source_currency,t.source_account_id,NULL,'debit',q.total_debit,p_stage <> 'paid'),
      (2,q.source_currency,NULL::UUID,'remit_position','credit',q.principal,p_stage <> 'paid'),
      (3,q.source_currency,NULL::UUID,'remit_fee','credit',q.fee,p_stage <> 'paid' AND q.fee > 0),
      (4,q.destination_currency,NULL::UUID,'remit_position','debit',q.destination_credit,p_stage <> 'paid'),
      (5,q.destination_currency,NULL::UUID,'remit_payable','credit',q.destination_credit,p_stage <> 'paid'),
      (6,q.destination_currency,NULL::UUID,'remit_payable','debit',q.destination_credit,p_stage = 'paid'),
      (7,q.destination_currency,NULL::UUID,'remit_treasury','credit',q.destination_credit,p_stage = 'paid')
    ) AS v(line,currency,customer_account,kind,side,amount,enabled)
    JOIN public.ledger_accounts a ON a.currency = v.currency
      AND (a.account_id = v.customer_account OR a.system_account_type = v.kind)
    WHERE t.id = p_id AND p_stage IN ('initiation','paid','failed_refunded') AND v.enabled
    UNION ALL
    SELECT v.line::SMALLINT,i.currency,a.id,v.side,i.amount
    FROM public.connect_funding_intents i
    JOIN public.connect_funding_settlements s ON s.intent_id = i.id
    JOIN public.connect_provider_events e ON e.intent_id = i.id AND e.outcome = 'confirmed'
    CROSS JOIN (VALUES (1,'provider_asset','debit'), (2,'clearing','credit')) AS v(line,kind,side)
    JOIN public.ledger_accounts a ON a.currency = i.currency AND a.system_account_type = v.kind
    WHERE i.id = p_id AND p_stage = 'external_funding'
    UNION ALL
    SELECT v.line::SMALLINT,f.currency,a.id,v.side,f.amount
    FROM public.remittance_payout_funding f
    CROSS JOIN (VALUES (1,'remit_treasury','debit'), (2,'capital','credit')) AS v(line,kind,side)
    JOIN public.ledger_accounts a ON a.currency = f.currency AND a.system_account_type = v.kind
    WHERE f.id = p_id AND p_stage = 'payout_funding'
$lines$;

CREATE FUNCTION public.assert_remittance_postings(p_id UUID, p_stage TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $verify$
DECLARE n INTEGER;
BEGIN
    SELECT CASE WHEN p_stage IN ('paid','external_funding') THEN 2 WHEN q.fee > 0 THEN 5 ELSE 4 END INTO n
    FROM public.remittance_transfers t JOIN public.remittance_quotes q ON q.id = t.quote_id WHERE t.id = p_id;
    IF p_stage IN ('external_funding','payout_funding') THEN n := 2; END IF;
    IF n IS NULL OR (SELECT count(*) FROM public.expected_remittance_postings(p_id,p_stage)) <> n
       OR (p_stage IN ('paid','failed_refunded') AND NOT EXISTS (
           SELECT 1 FROM public.remittance_outcomes WHERE transfer_id = p_id AND outcome = p_stage
       ))
       OR EXISTS (
          WITH actual AS (
              SELECT line,currency,account_id,side,amount FROM public.remittance_postings
              WHERE operation_id = p_id AND stage = p_stage
          ), expected AS (SELECT * FROM public.expected_remittance_postings(p_id,p_stage))
          (SELECT * FROM actual EXCEPT SELECT * FROM expected)
          UNION ALL (SELECT * FROM expected EXCEPT SELECT * FROM actual)
       ) OR EXISTS (
          SELECT 1 FROM public.remittance_postings WHERE operation_id = p_id AND stage = p_stage
          GROUP BY currency HAVING sum(CASE side WHEN 'debit' THEN amount ELSE -amount END) <> 0
       ) THEN
       RAISE EXCEPTION 'Incorrect remittance or funding postings' USING ERRCODE = '23514';
    END IF;
END;
$verify$;

CREATE FUNCTION public.write_remittance_postings(p_id UUID, p_stage TEXT)
RETURNS VOID LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $write$
BEGIN
    INSERT INTO public.remittance_postings (operation_id,stage,line,currency,account_id,side,amount)
    SELECT p_id,p_stage,p.* FROM public.expected_remittance_postings(p_id,p_stage) p;
    PERFORM public.assert_remittance_postings(p_id,p_stage);
END;
$write$;

CREATE FUNCTION public.check_remittance_posting()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $trigger$
BEGIN
    IF TG_TABLE_NAME = 'remittance_transfers' THEN
        PERFORM public.assert_remittance_postings(NEW.id,'initiation');
    ELSIF TG_TABLE_NAME = 'remittance_outcomes' THEN
        PERFORM public.assert_remittance_postings(NEW.transfer_id,NEW.outcome);
    ELSE
        PERFORM public.validate_currency_precision(NEW.amount,NEW.currency);
        PERFORM public.assert_remittance_postings(NEW.operation_id,NEW.stage);
    END IF;
    RETURN NULL;
END;
$trigger$;

CREATE CONSTRAINT TRIGGER verify_remittance_initiation AFTER INSERT ON public.remittance_transfers
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_remittance_posting();
CREATE CONSTRAINT TRIGGER verify_remittance_outcome AFTER INSERT ON public.remittance_outcomes
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_remittance_posting();
CREATE CONSTRAINT TRIGGER verify_remittance_lines AFTER INSERT ON public.remittance_postings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_remittance_posting();

DO $immutable$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['remittance_transfers','remittance_outcomes','remittance_postings','connect_funding_settlements','remittance_payout_funding'] LOOP
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification()',t);
        EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()',t);
    END LOOP;
END;
$immutable$;

CREATE FUNCTION public.consume_remittance_allowance(p_actor UUID,p_currency CHAR(3),p_amount NUMERIC)
RETURNS UUID LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $limit$
DECLARE
    rule public.transaction_limit_policies;
    period TEXT;
    period_start_date DATE;
    maximum NUMERIC;
    at_time TIMESTAMPTZ := clock_timestamp();
BEGIN
    SELECT limits.* INTO rule FROM public.transaction_limit_policies limits
    JOIN public.customer_regulatory_profiles profile ON profile.user_id = p_actor
    WHERE limits.country_code = profile.residence_country_code
      AND limits.service_code = 'INTERNATIONAL_TRANSFER' AND limits.currency = p_currency
      AND limits.risk_level = profile.risk_level AND limits.is_active AND limits.is_simulated
      AND limits.effective_from <= at_time AND (limits.effective_until IS NULL OR limits.effective_until > at_time)
    FOR SHARE OF limits,profile;

    IF NOT FOUND OR p_amount > rule.single_transaction_limit THEN
        RAISE EXCEPTION 'Remittance allowance unavailable' USING ERRCODE = 'RM004';
    END IF;
    FOREACH period IN ARRAY ARRAY['daily','monthly'] LOOP
        period_start_date := CASE period WHEN 'daily' THEN (at_time AT TIME ZONE 'UTC')::DATE
                             ELSE date_trunc('month',at_time AT TIME ZONE 'UTC')::DATE END;
        maximum := CASE period WHEN 'daily' THEN rule.daily_limit ELSE rule.monthly_limit END;
        INSERT INTO public.customer_transaction_limit_usage (user_id,service_code,currency,period_type,period_start,consumed_amount,transaction_count)
        VALUES (p_actor,'INTERNATIONAL_TRANSFER',p_currency,period,period_start_date,p_amount,1)
        ON CONFLICT (user_id,service_code,currency,period_type,period_start) DO UPDATE
          SET consumed_amount = customer_transaction_limit_usage.consumed_amount + EXCLUDED.consumed_amount,
              transaction_count = customer_transaction_limit_usage.transaction_count + 1,
              updated_at = at_time
          WHERE customer_transaction_limit_usage.consumed_amount + EXCLUDED.consumed_amount <= maximum;
        IF NOT FOUND THEN RAISE EXCEPTION 'Remittance allowance exceeded' USING ERRCODE = 'RM004'; END IF;
    END LOOP;
    RETURN rule.id;
END;
$limit$;

CREATE FUNCTION public.initiate_remittance(p_actor UUID,p_quote UUID,p_source UUID,p_key UUID)
RETURNS public.remittance_transfers LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $initiate$
DECLARE
    a public.accounts;
    q public.remittance_quotes;
    t public.remittance_transfers;
    b public.remittance_beneficiaries;
    policy UUID;
BEGIN
    SELECT * INTO a FROM public.accounts WHERE id = p_source AND user_id = p_actor AND is_active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Source account unavailable' USING ERRCODE = 'RM003'; END IF;
    PERFORM 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer' FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable' USING ERRCODE = 'RM001'; END IF;
    SELECT * INTO t FROM public.remittance_transfers WHERE owner_id = p_actor AND request_key = p_key;
    IF FOUND THEN
        IF ROW(t.quote_id,t.source_account_id) IS DISTINCT FROM ROW(p_quote,p_source) THEN
            RAISE EXCEPTION 'Remittance request conflict' USING ERRCODE = 'RM004';
        END IF;
        RETURN t;
    END IF;
    SELECT * INTO q FROM public.remittance_quotes WHERE id = p_quote AND owner_id = p_actor FOR UPDATE;
    IF NOT FOUND OR a.currency <> q.source_currency THEN
        RAISE EXCEPTION 'Quote unavailable' USING ERRCODE = 'RM003';
    END IF;
    IF EXISTS (SELECT 1 FROM public.remittance_transfers WHERE quote_id = q.id) THEN
        RAISE EXCEPTION 'Quote already used' USING ERRCODE = 'RM004';
    END IF;
    SELECT * INTO b FROM public.remittance_beneficiaries
    WHERE id = q.beneficiary_id AND owner_id = p_actor AND revoked_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Beneficiary unavailable' USING ERRCODE = 'RM003'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.list_remittance_corridors(p_actor) WHERE id = q.corridor_id) THEN
        RAISE EXCEPTION 'Corridor unavailable' USING ERRCODE = 'RM003';
    END IF;
    IF a.balance < q.total_debit THEN RAISE EXCEPTION 'Insufficient funds' USING ERRCODE = 'RM005'; END IF;

    UPDATE public.remittance_payout_reserves SET available = available - q.destination_credit
    WHERE currency = q.destination_currency AND available >= q.destination_credit;
    IF NOT FOUND THEN RAISE EXCEPTION 'Insufficient payout liquidity' USING ERRCODE = 'RM006'; END IF;
    IF q.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'Quote expired' USING ERRCODE = 'RM003'; END IF;
    policy := public.consume_remittance_allowance(p_actor,q.source_currency,q.total_debit);
    UPDATE public.accounts SET balance = balance - q.total_debit, updated_at = clock_timestamp() WHERE id = a.id;
    INSERT INTO public.remittance_transfers (owner_id,quote_id,source_account_id,request_key,policy_id)
    VALUES (p_actor,q.id,a.id,p_key,policy) RETURNING * INTO t;
    PERFORM public.write_remittance_postings(t.id,'initiation');
    INSERT INTO public.notifications (user_id,title,message,notification_type)
    VALUES (p_actor,'Remittance awaiting payout','Simulated remittance ' || t.id || ' awaits payout.','system');
    RETURN t;
END;
$initiate$;

CREATE FUNCTION public.resolve_remittance(
    p_channel TEXT,p_event UUID,p_transfer UUID,p_amount NUMERIC,p_currency TEXT,p_outcome TEXT
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $resolve$
DECLARE
    t public.remittance_transfers;
    q public.remittance_quotes;
    e public.remittance_outcomes;
    stage TEXT;
BEGIN
    SELECT * INTO t FROM public.remittance_transfers WHERE id = p_transfer FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Transfer unavailable' USING ERRCODE = 'RM003'; END IF;
    SELECT * INTO STRICT q FROM public.remittance_quotes WHERE id = t.quote_id;
    IF q.destination_credit IS DISTINCT FROM p_amount OR trim(q.destination_currency) IS DISTINCT FROM p_currency
       OR NOT EXISTS (SELECT 1 FROM public.remittance_corridors WHERE id = q.corridor_id AND channel = p_channel)
       OR p_outcome NOT IN ('confirmed','failed') THEN
        RAISE EXCEPTION 'Payout event mismatch' USING ERRCODE = 'RM003';
    END IF;
    stage := CASE p_outcome WHEN 'confirmed' THEN 'paid' ELSE 'failed_refunded' END;
    SELECT * INTO e FROM public.remittance_outcomes WHERE transfer_id = t.id;
    IF FOUND THEN
        IF e.event_id IS DISTINCT FROM p_event OR e.outcome IS DISTINCT FROM stage THEN
            RAISE EXCEPTION 'Payout event conflict' USING ERRCODE = 'RM004';
        END IF;
        RETURN t.id;
    END IF;
    IF stage = 'failed_refunded' THEN
        UPDATE public.accounts SET balance = balance + q.total_debit, updated_at = clock_timestamp() WHERE id = t.source_account_id;
        UPDATE public.remittance_payout_reserves SET available = available + q.destination_credit WHERE currency = q.destination_currency;
    END IF;
    INSERT INTO public.remittance_outcomes (event_id,transfer_id,outcome) VALUES (p_event,t.id,stage);
    PERFORM public.write_remittance_postings(t.id,stage);
    INSERT INTO public.notifications (user_id,title,message,notification_type)
    VALUES (t.owner_id,'Remittance updated','Simulated remittance ' || t.id || ' status: ' || stage,'system');
    RETURN t.id;
END;
$resolve$;

CREATE FUNCTION public.read_remittance_transfer(p_actor UUID,p_transfer UUID DEFAULT NULL)
RETURNS TABLE (id UUID, quote_id UUID, source_currency TEXT, destination_currency TEXT,
    principal TEXT, fee TEXT, total_debit TEXT, destination_credit TEXT, rate TEXT, status TEXT,
    initiated_at TIMESTAMPTZ, resolved_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $read$
    SELECT t.id,t.quote_id,trim(q.source_currency),trim(q.destination_currency),
           q.principal::TEXT,q.fee::TEXT,q.total_debit::TEXT,q.destination_credit::TEXT,q.rate::TEXT,
           COALESCE(e.outcome,'awaiting_payout'),t.initiated_at,e.recorded_at
    FROM public.remittance_transfers t JOIN public.remittance_quotes q ON q.id = t.quote_id
    JOIN public.users u ON u.id = t.owner_id LEFT JOIN public.remittance_outcomes e ON e.transfer_id = t.id
    WHERE t.owner_id = p_actor AND u.is_active AND u.role = 'customer' AND (p_transfer IS NULL OR t.id = p_transfer)
    ORDER BY t.initiated_at DESC LIMIT 100
$read$;

CREATE FUNCTION public.post_connect_funding(p_intent UUID)
RETURNS UUID LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $post$
DECLARE
    i public.connect_funding_intents;
    entry public.transactions;
    journal UUID;
    debit_id UUID;
    credit_id UUID;
BEGIN
    SELECT * INTO STRICT i FROM public.connect_funding_intents WHERE id = p_intent FOR UPDATE;
    SELECT transaction_id INTO entry.id FROM public.connect_funding_settlements WHERE intent_id = i.id;
    IF FOUND THEN RETURN entry.id; END IF;

    IF NOT EXISTS (SELECT 1 FROM public.connect_funding_methods
                   WHERE (country,currency,method) = (i.country,i.currency,i.method) AND is_active)
       OR NOT EXISTS (SELECT 1 FROM public.customer_regulatory_profiles
                      WHERE user_id = i.owner_id AND residence_country_code = i.country)
       OR NOT EXISTS (SELECT 1 FROM public.accounts
                      WHERE id = i.account_id AND user_id = i.owner_id AND currency = i.currency AND is_active)
       OR NOT public.is_customer_service_eligible(i.owner_id,'DEPOSIT') THEN
        RAISE EXCEPTION 'Funding eligibility denied' USING ERRCODE = 'CF001';
    END IF;

    IF i.method <> 'fintrans_banking' AND NOT EXISTS (
        SELECT 1 FROM public.connect_provider_events WHERE intent_id = i.id AND outcome = 'confirmed'
    ) THEN RAISE EXCEPTION 'Verified confirmation required' USING ERRCODE = 'CF001'; END IF;

    PERFORM 1 FROM public.accounts WHERE id IN (i.account_id,i.source_account_id) ORDER BY id FOR UPDATE;
    INSERT INTO public.transactions (
        reference,source_account_id,destination_account_id,transaction_type,amount,currency,status,idempotency_key
    ) VALUES ('CONNECT-' || i.id,i.source_account_id,i.account_id,
              CASE WHEN i.source_account_id IS NULL THEN 'deposit' ELSE 'transfer' END,
              i.amount,i.currency,'pending',gen_random_uuid()) RETURNING * INTO entry;
    SELECT * INTO entry FROM public.settle_financial_transaction(entry.id,i.owner_id);

    SELECT id INTO STRICT debit_id FROM public.ledger_accounts a WHERE a.currency = i.currency AND (
        a.account_id = i.source_account_id OR (i.source_account_id IS NULL AND a.system_account_type = 'clearing')
    );
    SELECT id INTO STRICT credit_id FROM public.ledger_accounts WHERE account_id = i.account_id AND currency = i.currency;
    INSERT INTO public.ledger_journals(transaction_id,description,currency)
    VALUES (entry.id,'Simulated Connect funding',i.currency) RETURNING id INTO journal;
    INSERT INTO public.ledger_postings(journal_id,ledger_account_id,entry_type,amount,currency)
    VALUES (journal,debit_id,'debit',i.amount,i.currency),(journal,credit_id,'credit',i.amount,i.currency);
    INSERT INTO public.notifications(user_id,transaction_id,title,message,notification_type)
    VALUES (i.owner_id,entry.id,'Connect funding settled','Simulated Connect funding settled.','transaction');

    INSERT INTO public.connect_funding_settlements(intent_id,transaction_id) VALUES(i.id,entry.id);
    -- The ordinary deposit ledger debits clearing. Reclassify that debit to
    -- the simulated provider asset in the same database transaction.
    IF i.method <> 'fintrans_banking' THEN PERFORM public.write_remittance_postings(i.id,'external_funding'); END IF;
    -- Execute the legacy banking constraint triggers within this controlled
    -- owner context. The external confirmation role has no table reads.
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;
    RETURN entry.id;
END;
$post$;

CREATE FUNCTION public.post_confirmed_connect_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $trigger$
BEGIN
    IF NEW.outcome = 'confirmed' THEN PERFORM public.post_connect_funding(NEW.intent_id); END IF;
    RETURN NULL;
END;
$trigger$;

CREATE TRIGGER post_verified_funding AFTER INSERT ON public.connect_provider_events
FOR EACH ROW EXECUTE FUNCTION public.post_confirmed_connect_event();

CREATE FUNCTION public.execute_connect_banking_funding(p_actor UUID,p_intent UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $bank$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.connect_funding_intents WHERE id = p_intent AND owner_id = p_actor AND method = 'fintrans_banking') THEN
        RAISE EXCEPTION 'Funding intent unavailable' USING ERRCODE = 'CF003';
    END IF;
    RETURN public.post_connect_funding(p_intent);
END;
$bank$;

CREATE OR REPLACE FUNCTION public.get_connect_funding_intent(p_actor UUID, p_intent UUID)
RETURNS TABLE (id UUID, method TEXT, amount TEXT, currency TEXT, status TEXT)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $read$
    SELECT i.id,i.method,i.amount::TEXT,trim(i.currency),
           CASE WHEN s.transaction_id IS NOT NULL THEN 'settled'
                WHEN e.outcome = 'failed' THEN 'failed' ELSE 'awaiting_confirmation' END
    FROM public.connect_funding_intents i JOIN public.users u ON u.id = i.owner_id
    LEFT JOIN public.connect_provider_events e ON e.intent_id = i.id
    LEFT JOIN public.connect_funding_settlements s ON s.intent_id = i.id
    WHERE i.id = p_intent AND i.owner_id = p_actor AND u.is_active AND u.role = 'customer'
$read$;

CREATE FUNCTION public.get_connect_funding_transaction(p_actor UUID,p_intent UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $read$
    SELECT s.transaction_id FROM public.connect_funding_settlements s
    JOIN public.connect_funding_intents i ON i.id = s.intent_id
    WHERE i.id = p_intent AND i.owner_id = p_actor
$read$;

CREATE FUNCTION public.fund_remittance_payout(p_actor UUID,p_currency TEXT,p_amount NUMERIC,p_key UUID)
RETURNS public.remittance_payout_funding LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fund$
DECLARE f public.remittance_payout_funding;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('remittance-funding:' || p_actor::TEXT,0));
    PERFORM 1 FROM public.lock_active_administrator(p_actor);
    IF NOT FOUND THEN RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'RM001'; END IF;
    IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_key IS NULL
       OR p_amount IS NULL OR p_amount <= 0 OR p_amount >= 1000000000000000 THEN
        RAISE EXCEPTION 'Invalid payout funding amount' USING ERRCODE = 'RM002';
    END IF;
    SELECT * INTO f FROM public.remittance_payout_funding WHERE actor_id = p_actor AND request_key = p_key;
    IF FOUND THEN
        IF f.currency <> p_currency OR f.amount <> p_amount THEN
            RAISE EXCEPTION 'Funding request conflict' USING ERRCODE = 'RM004';
        END IF;
        RETURN f;
    END IF;
    PERFORM public.validate_active_currency(p_currency::CHAR(3));
    PERFORM public.validate_currency_precision(p_amount,p_currency::CHAR(3));
    UPDATE public.remittance_payout_reserves SET available = available + p_amount WHERE currency = p_currency;
    IF NOT FOUND THEN RAISE EXCEPTION 'Payout reserve unavailable' USING ERRCODE = 'RM003'; END IF;
    INSERT INTO public.remittance_payout_funding (actor_id,request_key,currency,amount)
    VALUES(p_actor,p_key,p_currency,p_amount) RETURNING * INTO f;
    PERFORM public.write_remittance_postings(f.id,'payout_funding');
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES (p_actor,'SIMULATED_REMITTANCE_TREASURY','remittance_funding',f.id,
            jsonb_build_object('currency',p_currency,'amount',p_amount),'success');
    RETURN f;
END;
$fund$;
REVOKE ALL ON FUNCTION public.fund_remittance_payout(UUID,TEXT,NUMERIC,UUID) FROM PUBLIC,fintrans_app;
GRANT EXECUTE ON FUNCTION public.fund_remittance_payout(UUID,TEXT,NUMERIC,UUID) TO fintrans_fx_admin;

CREATE FUNCTION public.get_remittance_receipt(p_actor UUID, p_reference TEXT)
RETURNS TABLE (
    reference TEXT, transaction_id UUID, original_receipt TEXT, operation TEXT, status TEXT,
    completed_at TIMESTAMPTZ, source_currency TEXT, destination_currency TEXT, principal TEXT,
    fee TEXT, total_debit TEXT, destination_credit TEXT, rate TEXT,
    source_account TEXT, destination_account TEXT, simulated BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $receipt$
    SELECT p_reference,t.id,CASE WHEN e.outcome = 'failed_refunded' THEN 'FT-R-' || t.id END,
           CASE e.outcome WHEN 'paid' THEN 'remittance' ELSE 'remittance_refund' END,
           e.outcome,e.recorded_at,trim(q.source_currency),trim(q.destination_currency),
           q.principal::TEXT,q.fee::TEXT,q.total_debit::TEXT,
           CASE WHEN e.outcome = 'paid' THEN q.destination_credit::TEXT END,q.rate::TEXT,
           '****' || right(a.account_number,4),NULL::TEXT,TRUE
    FROM public.remittance_transfers t JOIN public.remittance_quotes q ON q.id = t.quote_id
    JOIN public.remittance_outcomes e ON e.transfer_id = t.id
    JOIN public.accounts a ON a.id = t.source_account_id
    JOIN public.users u ON u.id = t.owner_id
    WHERE t.id = substr(p_reference,6)::UUID AND t.owner_id = p_actor AND u.role = 'customer' AND u.is_active
      AND ((left(p_reference,5) = 'FT-R-' AND e.outcome = 'paid')
        OR (left(p_reference,5) = 'FT-U-' AND e.outcome = 'failed_refunded'))
$receipt$;

REVOKE ALL ON FUNCTION public.get_remittance_receipt(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_remittance_receipt(UUID,TEXT) TO fintrans_app;

REVOKE ALL ON public.remittance_payout_reserves,public.remittance_payout_funding,
    public.remittance_transfers,public.remittance_outcomes,public.remittance_postings,
    public.connect_funding_settlements FROM PUBLIC,fintrans_app,fintrans_connect_confirm;
REVOKE ALL ON FUNCTION public.expected_remittance_postings(UUID,TEXT),public.assert_remittance_postings(UUID,TEXT),
    public.write_remittance_postings(UUID,TEXT),public.check_remittance_posting(),public.consume_remittance_allowance(UUID,CHAR,NUMERIC),
    public.initiate_remittance(UUID,UUID,UUID,UUID),public.read_remittance_transfer(UUID,UUID),
    public.resolve_remittance(TEXT,UUID,UUID,NUMERIC,TEXT,TEXT),public.post_connect_funding(UUID),
    public.post_confirmed_connect_event(),public.execute_connect_banking_funding(UUID,UUID),
    public.get_connect_funding_transaction(UUID,UUID) FROM PUBLIC,fintrans_app,fintrans_connect_confirm;
GRANT EXECUTE ON FUNCTION public.initiate_remittance(UUID,UUID,UUID,UUID),public.read_remittance_transfer(UUID,UUID),
    public.execute_connect_banking_funding(UUID,UUID),public.get_connect_funding_transaction(UUID,UUID) TO fintrans_app;
GRANT EXECUTE ON FUNCTION public.resolve_remittance(TEXT,UUID,UUID,NUMERIC,TEXT,TEXT) TO fintrans_connect_confirm;

COMMIT;
