\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised merchant migration'; END IF;
END;
$guard$;

ALTER TABLE public.ledger_accounts DROP CONSTRAINT valid_system_account_classification,
    ADD CONSTRAINT valid_system_account_classification CHECK (
      (account_scope = 'customer' AND system_account_type IS NULL) OR
      (account_scope = 'system' AND system_account_type IS NOT NULL AND (
        (system_account_type IN ('clearing','settlement','fx','treasury','remit_position','provider_asset','remit_treasury') AND account_category = 'asset')
        OR (system_account_type = 'capital' AND account_category = 'equity')
        OR (system_account_type IN ('fx_fee','remit_fee') AND account_category = 'revenue')
        OR (system_account_type IN ('remit_payable','merchant_payable','protected_hold') AND account_category = 'liability')
      ))
    );

INSERT INTO public.ledger_accounts(account_code,account_name,account_category,account_scope,normal_balance,currency,system_account_type)
SELECT 'SYSTEM_' || upper(k.kind) || '_' || trim(c.code),'Simulated ' || k.kind,
       'liability','system','credit',c.code,k.kind
FROM public.currencies c CROSS JOIN (VALUES ('merchant_payable'),('protected_hold')) k(kind);

CREATE TABLE public.pay_operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    intent_id UUID UNIQUE NOT NULL REFERENCES public.pay_checkout_intents(id),
    payer_id UUID NOT NULL REFERENCES public.users(id),
    source_account_id UUID NOT NULL REFERENCES public.accounts(id),
    card_id UUID REFERENCES public.simulated_cards(id),
    request_key UUID NOT NULL,
    policy_id UUID NOT NULL REFERENCES public.transaction_limit_policies(id),
    completed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (payer_id,request_key)
);
CREATE INDEX pay_card_activity ON public.pay_operations(card_id,completed_at);

CREATE TABLE public.pay_operation_actions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operation_id UUID NOT NULL REFERENCES public.pay_operations(id),
    action TEXT NOT NULL CHECK(action IN ('release','refund','settle')),
    actor_id UUID NOT NULL REFERENCES public.users(id),
    payout_account_id UUID REFERENCES public.accounts(id),
    decision_reference TEXT CHECK (length(btrim(decision_reference)) BETWEEN 1 AND 100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(operation_id,action),
    CHECK((action = 'settle') = (payout_account_id IS NOT NULL)),
    CHECK((action = 'release') = (decision_reference IS NOT NULL))
);
CREATE UNIQUE INDEX pay_terminal_action ON public.pay_operation_actions(operation_id)
WHERE action IN ('refund','settle');

CREATE TABLE public.pay_postings (
    operation_id UUID NOT NULL REFERENCES public.pay_operations(id),
    stage TEXT NOT NULL CHECK(stage IN ('capture','release','refund','settle')),
    currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    debit_account UUID NOT NULL,
    credit_account UUID NOT NULL,
    amount NUMERIC NOT NULL CHECK(amount > 0 AND amount < 1000000000000000),
    PRIMARY KEY(operation_id,stage),
    FOREIGN KEY(debit_account,currency) REFERENCES public.ledger_accounts(id,currency),
    FOREIGN KEY(credit_account,currency) REFERENCES public.ledger_accounts(id,currency),
    CHECK(debit_account <> credit_account)
);

CREATE FUNCTION public.expected_pay_posting(p_operation UUID,p_stage TEXT)
RETURNS TABLE(operation_id UUID,stage TEXT,currency CHAR(3),debit_account UUID,credit_account UUID,amount NUMERIC)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $posting$
    SELECT o.id,p_stage,i.currency,
      CASE p_stage WHEN 'capture' THEN payer.id WHEN 'release' THEN protected.id WHEN 'settle' THEN merchant.id
        ELSE CASE WHEN release.id IS NOT NULL THEN merchant.id ELSE holding.id END END,
      CASE p_stage WHEN 'capture' THEN holding.id WHEN 'release' THEN merchant.id
        WHEN 'settle' THEN payout.id ELSE payer.id END,i.amount
    FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
    JOIN public.ledger_accounts payer ON payer.account_id = o.source_account_id AND payer.currency = i.currency
    JOIN public.ledger_accounts holding ON holding.currency = i.currency AND holding.system_account_type =
        CASE WHEN i.mode IN ('protected_purchase','protected_milestone') THEN 'protected_hold' ELSE 'merchant_payable' END
    JOIN public.ledger_accounts merchant ON merchant.currency = i.currency AND merchant.system_account_type = 'merchant_payable'
    JOIN public.ledger_accounts protected ON protected.currency = i.currency AND protected.system_account_type = 'protected_hold'
    LEFT JOIN public.pay_operation_actions current_action ON current_action.operation_id = o.id AND current_action.action = p_stage
    LEFT JOIN public.pay_operation_actions release ON release.operation_id = o.id AND release.action = 'release'
    LEFT JOIN public.ledger_accounts payout ON payout.account_id = current_action.payout_account_id AND payout.currency = i.currency
    WHERE o.id = p_operation AND (p_stage = 'capture' OR current_action.id IS NOT NULL)
$posting$;

CREATE FUNCTION public.verify_pay_posting()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $verify$
DECLARE target UUID;
        stage_name TEXT;
        expected public.pay_postings;
BEGIN
    IF TG_TABLE_NAME = 'pay_operations' THEN target := NEW.id; stage_name := 'capture';
    ELSIF TG_TABLE_NAME = 'pay_operation_actions' THEN target := NEW.operation_id; stage_name := NEW.action;
    ELSE target := NEW.operation_id; stage_name := NEW.stage; END IF;

    SELECT * INTO STRICT expected FROM public.expected_pay_posting(target,stage_name);
    PERFORM public.validate_currency_precision(expected.amount,expected.currency);
    IF NOT EXISTS (SELECT 1 FROM public.pay_postings p WHERE p = expected) THEN
        RAISE EXCEPTION 'Incorrect payment posting' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$verify$;
CREATE CONSTRAINT TRIGGER verify_pay_posting AFTER INSERT ON public.pay_postings
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.verify_pay_posting();
CREATE CONSTRAINT TRIGGER verify_pay_capture AFTER INSERT ON public.pay_operations
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.verify_pay_posting();
CREATE CONSTRAINT TRIGGER verify_pay_action AFTER INSERT ON public.pay_operation_actions
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.verify_pay_posting();

DO $immutable$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['pay_operations','pay_operation_actions','pay_postings'] LOOP
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification()',t);
        EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()',t);
    END LOOP;
END;
$immutable$;

CREATE FUNCTION public.consume_pay_allowance(p_actor UUID,p_currency CHAR(3),p_amount NUMERIC,p_service TEXT,p_time TIMESTAMPTZ)
RETURNS UUID LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp
AS $limits$
DECLARE rule public.transaction_limit_policies;
        period TEXT;
        start_date DATE;
        maximum NUMERIC;
        at_time TIMESTAMPTZ := p_time;
BEGIN
    SELECT limits.* INTO rule FROM public.transaction_limit_policies limits
    JOIN public.customer_regulatory_profiles profile ON profile.user_id = p_actor
    WHERE limits.country_code = profile.residence_country_code
      AND limits.service_code = p_service AND limits.currency = p_currency
      AND limits.risk_level = profile.risk_level AND limits.is_active AND limits.is_simulated
      AND limits.effective_from <= at_time AND (limits.effective_until IS NULL OR limits.effective_until > at_time)
    FOR SHARE OF limits,profile;
    IF NOT FOUND OR p_amount > rule.single_transaction_limit THEN
        RAISE EXCEPTION 'Payment allowance unavailable' USING ERRCODE = 'PD004';
    END IF;
    FOREACH period IN ARRAY ARRAY['daily','monthly'] LOOP
        start_date := CASE period WHEN 'daily' THEN (at_time AT TIME ZONE 'UTC')::DATE
                     ELSE date_trunc('month',at_time AT TIME ZONE 'UTC')::DATE END;
        maximum := CASE period WHEN 'daily' THEN rule.daily_limit ELSE rule.monthly_limit END;
        INSERT INTO public.customer_transaction_limit_usage(user_id,service_code,currency,period_type,period_start,consumed_amount,transaction_count)
        VALUES(p_actor,p_service,p_currency,period,start_date,p_amount,1)
        ON CONFLICT(user_id,service_code,currency,period_type,period_start) DO UPDATE
            SET consumed_amount = customer_transaction_limit_usage.consumed_amount + EXCLUDED.consumed_amount,
                transaction_count = customer_transaction_limit_usage.transaction_count + 1,updated_at = at_time
            WHERE customer_transaction_limit_usage.consumed_amount + EXCLUDED.consumed_amount <= maximum;
        IF NOT FOUND THEN RAISE EXCEPTION 'Payment allowance exceeded' USING ERRCODE = 'PD004'; END IF;
    END LOOP;
    RETURN rule.id;
END;
$limits$;

CREATE FUNCTION public.capture_pay_checkout(p_actor UUID,p_intent UUID,p_account UUID,p_card UUID,p_key UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $capture$
DECLARE i public.pay_checkout_intents;
        a public.accounts;
        c public.simulated_cards;
        o public.pay_operations;
        service TEXT;
        policy UUID;
        spent NUMERIC;
        authorised_at TIMESTAMPTZ;
BEGIN
    SELECT * INTO i FROM public.pay_checkout_intents WHERE id = p_intent FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Checkout unavailable' USING ERRCODE = 'PD003'; END IF;
    SELECT * INTO a FROM public.accounts WHERE id = p_account AND user_id = p_actor AND is_active FOR UPDATE;
    IF NOT FOUND OR a.currency <> i.currency THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE = 'PD003'; END IF;
    PERFORM 1 FROM public.users WHERE id = p_actor AND is_active AND role = 'customer' FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer unavailable' USING ERRCODE = 'PD003'; END IF;
    SELECT * INTO o FROM public.pay_operations WHERE payer_id = p_actor AND request_key = p_key;
    IF FOUND THEN
        IF ROW(o.intent_id,o.source_account_id,o.card_id) IS DISTINCT FROM ROW(p_intent,p_account,p_card) THEN
            RAISE EXCEPTION 'Payment request conflict' USING ERRCODE = 'PD004';
        END IF;
        RETURN o.id;
    END IF;
    IF EXISTS (SELECT 1 FROM public.pay_operations WHERE intent_id = i.id)
       OR i.expires_at <= clock_timestamp()
       OR NOT EXISTS (SELECT 1 FROM public.pay_merchants WHERE id = i.merchant_id AND active AND owner_id <> p_actor)
    THEN RAISE EXCEPTION 'Checkout unavailable' USING ERRCODE = 'PD004'; END IF;
    IF a.balance < i.amount THEN RAISE EXCEPTION 'Insufficient customer balance' USING ERRCODE = 'PD004'; END IF;

    service := CASE WHEN i.mode IN ('protected_purchase','protected_milestone') THEN 'PROTECTED_PAYMENT' ELSE 'MERCHANT_PAYMENT' END;
    IF NOT public.is_customer_service_eligible(p_actor,service)
       OR NOT EXISTS (
           SELECT 1 FROM public.pay_merchants WHERE id = i.merchant_id
           AND public.is_customer_service_eligible(owner_id,'MERCHANT_PAYMENT')
       ) THEN RAISE EXCEPTION 'Payment eligibility denied' USING ERRCODE = 'PD003'; END IF;
    PERFORM public.validate_active_currency(i.currency);
    PERFORM public.validate_currency_precision(i.amount,i.currency);

    authorised_at := clock_timestamp();
    IF p_card IS NOT NULL THEN
        SELECT * INTO c FROM public.simulated_cards WHERE id = p_card AND owner_id = p_actor AND account_id = a.id FOR UPDATE;
        IF NOT FOUND OR c.status <> 'active' OR NOT public.is_customer_service_eligible(p_actor,'CARD_PAYMENT')
        THEN RAISE EXCEPTION 'Card unavailable' USING ERRCODE = 'PD003'; END IF;
        authorised_at := clock_timestamp();
        SELECT COALESCE(sum(pi.amount),0) INTO spent FROM public.pay_operations po
        JOIN public.pay_checkout_intents pi ON pi.id = po.intent_id
        WHERE po.card_id = c.id AND po.completed_at >= (date_trunc('day',authorised_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
        IF spent + i.amount > c.spending_limit THEN RAISE EXCEPTION 'Card spending limit exceeded' USING ERRCODE = 'PD004'; END IF;
        PERFORM public.consume_pay_allowance(p_actor,i.currency,i.amount,'CARD_PAYMENT',authorised_at);
    END IF;
    policy := public.consume_pay_allowance(p_actor,i.currency,i.amount,service,authorised_at);
    UPDATE public.accounts SET balance = balance - i.amount,updated_at = clock_timestamp() WHERE id = a.id;
    INSERT INTO public.pay_operations(intent_id,payer_id,source_account_id,card_id,request_key,policy_id,completed_at)
        VALUES(i.id,p_actor,a.id,p_card,p_key,policy,authorised_at) RETURNING * INTO o;
    INSERT INTO public.pay_postings SELECT p.* FROM public.expected_pay_posting(o.id,'capture') p;
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES(p_actor,'Payment recorded','Simulated payment ' || o.id || ' was recorded.','system');
    RETURN o.id;
END;
$capture$;

CREATE FUNCTION public.apply_pay_action(p_actor UUID,p_id UUID,p_action TEXT,p_account UUID,p_reference TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $action$
DECLARE o public.pay_operations;
        i public.pay_checkout_intents;
        x public.pay_operation_actions;
        owner_id UUID;
        protected BOOLEAN;
        released BOOLEAN;
BEGIN
    SELECT * INTO o FROM public.pay_operations WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Payment unavailable' USING ERRCODE = 'PD003'; END IF;
    SELECT * INTO STRICT i FROM public.pay_checkout_intents WHERE id = o.intent_id;
    SELECT m.owner_id INTO STRICT owner_id FROM public.pay_merchants m WHERE m.id = i.merchant_id;
    protected := i.mode IN ('protected_purchase','protected_milestone');
    IF (p_action IN ('settle','refund') AND p_actor IS DISTINCT FROM owner_id)
       OR (p_action = 'release' AND (NOT protected OR p_actor IS DISTINCT FROM o.payer_id))
       OR p_action NOT IN ('settle','refund','release') THEN
        RAISE EXCEPTION 'Payment action unavailable' USING ERRCODE = 'PD003';
    END IF;
    SELECT * INTO x FROM public.pay_operation_actions WHERE operation_id = o.id AND action = p_action;
    IF FOUND THEN
        IF ROW(x.payout_account_id,x.decision_reference) IS DISTINCT FROM ROW(p_account,p_reference) THEN
            RAISE EXCEPTION 'Action request conflict' USING ERRCODE = 'PD004';
        END IF;
        RETURN x.id;
    END IF;
    IF EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE operation_id = o.id AND action IN ('refund','settle')) THEN
        RAISE EXCEPTION 'Payment already final' USING ERRCODE = 'PD004';
    END IF;

    IF p_action = 'settle' THEN
        SELECT EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE operation_id = o.id AND action = 'release') INTO released;
        IF (protected AND NOT released) OR NOT public.is_customer_service_eligible(p_actor,'MERCHANT_SETTLEMENT') THEN
            RAISE EXCEPTION 'Settlement unavailable' USING ERRCODE = 'PD003';
        END IF;
        UPDATE public.accounts SET balance = balance + i.amount,updated_at = clock_timestamp()
        WHERE id = p_account AND user_id = p_actor AND currency = i.currency AND is_active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Settlement account unavailable' USING ERRCODE = 'PD003'; END IF;
    ELSIF p_action = 'refund' THEN
        UPDATE public.accounts SET balance = balance + i.amount,updated_at = clock_timestamp()
        WHERE id = o.source_account_id AND user_id = o.payer_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Refund account unavailable' USING ERRCODE = 'PD003'; END IF;
    END IF;
    INSERT INTO public.pay_operation_actions(operation_id,action,actor_id,payout_account_id,decision_reference)
    VALUES(o.id,p_action,p_actor,p_account,p_reference) RETURNING * INTO x;
    INSERT INTO public.pay_postings SELECT p.* FROM public.expected_pay_posting(o.id,p_action) p;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_PAYMENT_ACTION','pay_operation',o.id,jsonb_build_object('action',p_action),'success');
    INSERT INTO public.notifications(user_id,title,message,notification_type)
    VALUES(o.payer_id,'Payment updated','Simulated payment ' || o.id || ' status: ' || p_action,'system');
    RETURN x.id;
END;
$action$;

CREATE FUNCTION public.read_pay_operations(p_actor UUID)
RETURNS TABLE(id UUID,intent_id UUID,mode TEXT,currency CHAR(3),amount TEXT,status TEXT,completed_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $history$
    SELECT o.id,i.id,i.mode,i.currency,i.amount::TEXT,
        COALESCE((SELECT action FROM public.pay_operation_actions a WHERE a.operation_id = o.id
                  ORDER BY (a.action IN ('settle','refund')) DESC,a.created_at DESC LIMIT 1),
                 CASE WHEN i.mode IN ('protected_purchase','protected_milestone') THEN 'held' ELSE 'captured' END),
        o.completed_at
    FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
    JOIN public.pay_merchants m ON m.id = i.merchant_id
    WHERE o.payer_id = p_actor OR m.owner_id = p_actor
    ORDER BY o.completed_at DESC LIMIT 100
$history$;

CREATE FUNCTION public.read_pay_checkout(p_actor UUID,p_intent UUID)
RETURNS TABLE (id UUID,merchant_name TEXT,currency CHAR(3),amount TEXT,mode TEXT,expires_at TIMESTAMPTZ,status TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $checkout$
    SELECT i.id,m.name,i.currency,i.amount::TEXT,i.mode,i.expires_at,
        CASE WHEN EXISTS (SELECT 1 FROM public.pay_operations o WHERE o.intent_id = i.id) THEN 'used'
             WHEN i.expires_at <= statement_timestamp() THEN 'expired' ELSE 'ready' END
    FROM public.pay_checkout_intents i JOIN public.pay_merchants m ON m.id = i.merchant_id
    WHERE i.id = p_intent AND m.active
      AND EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND role = 'customer' AND is_active)
$checkout$;
REVOKE ALL ON FUNCTION public.read_pay_checkout(UUID,UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.read_pay_checkout(UUID,UUID) TO fintrans_app;

CREATE FUNCTION public.get_pay_receipt(p_actor UUID,p_reference TEXT)
RETURNS TABLE (
    reference TEXT, transaction_id UUID, original_receipt TEXT, operation TEXT, status TEXT,
    completed_at TIMESTAMPTZ, source_currency TEXT, destination_currency TEXT, principal TEXT,
    fee TEXT, total_debit TEXT, destination_credit TEXT, rate TEXT,
    source_account TEXT, destination_account TEXT, simulated BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $receipt$
    SELECT p_reference,o.id,CASE WHEN left(p_reference,5) = 'FT-V-' THEN 'FT-P-' || o.id END,
        CASE WHEN left(p_reference,5) = 'FT-V-' THEN 'payment_refund' ELSE 'payment_capture' END,
        CASE WHEN left(p_reference,5) = 'FT-V-' THEN 'refunded' ELSE 'completed' END,
        CASE WHEN left(p_reference,5) = 'FT-V-' THEN r.created_at ELSE o.completed_at END,
        trim(i.currency),trim(i.currency),i.amount::TEXT,'0',
        CASE WHEN left(p_reference,5) = 'FT-P-' THEN i.amount::TEXT END,
        CASE WHEN left(p_reference,5) = 'FT-V-' THEN i.amount::TEXT END,NULL::TEXT,
        '****' || right(a.account_number,4),NULL::TEXT,TRUE
    FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
    JOIN public.accounts a ON a.id = o.source_account_id
    JOIN public.users u ON u.id = o.payer_id
    LEFT JOIN public.pay_operation_actions r ON r.operation_id = o.id AND r.action = 'refund'
    WHERE o.id = substr(p_reference,6)::UUID AND o.payer_id = p_actor AND u.is_active
      AND (left(p_reference,5) = 'FT-P-' OR (left(p_reference,5) = 'FT-V-' AND r.id IS NOT NULL))
$receipt$;
REVOKE ALL ON FUNCTION public.get_pay_receipt(UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_pay_receipt(UUID,TEXT) TO fintrans_app;

REVOKE ALL ON public.pay_operations,public.pay_operation_actions,public.pay_postings FROM PUBLIC,fintrans_app;
REVOKE ALL ON FUNCTION public.expected_pay_posting(UUID,TEXT),public.verify_pay_posting(),
    public.consume_pay_allowance(UUID,CHAR,NUMERIC,TEXT,TIMESTAMPTZ),public.capture_pay_checkout(UUID,UUID,UUID,UUID,UUID),
    public.apply_pay_action(UUID,UUID,TEXT,UUID,TEXT),public.read_pay_operations(UUID) FROM PUBLIC,fintrans_app;
GRANT EXECUTE ON FUNCTION public.capture_pay_checkout(UUID,UUID,UUID,UUID,UUID),
    public.apply_pay_action(UUID,UUID,TEXT,UUID,TEXT),public.read_pay_operations(UUID) TO fintrans_app;

COMMIT;
