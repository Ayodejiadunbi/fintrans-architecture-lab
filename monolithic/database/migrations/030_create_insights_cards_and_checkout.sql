\set ON_ERROR_STOP on
BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = 'public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised product foundation migration'; END IF;
END;
$guard$;

CREATE TABLE public.insights_budgets (
    owner_id UUID NOT NULL REFERENCES public.users(id),
    month DATE NOT NULL CHECK (extract(day FROM month) = 1),
    currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    category TEXT NOT NULL CHECK (category IN ('cash','transfer','uncategorised','food','transport','housing','other')),
    amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 1000000000000000),
    PRIMARY KEY (owner_id,month,currency,category)
);
CREATE TABLE public.insights_categories (
    owner_id UUID NOT NULL REFERENCES public.users(id),
    transaction_id UUID NOT NULL REFERENCES public.transactions(id),
    category TEXT NOT NULL CHECK (category IN ('food','transport','housing','other','uncategorised')),
    PRIMARY KEY (owner_id,transaction_id)
);

CREATE VIEW public.insights_banking_outflows AS
SELECT t.id,t.completed_at,a.user_id,t.currency,t.amount,
       CASE WHEN t.transaction_type = 'withdrawal' THEN 'cash' ELSE 'transfer' END AS category,
       t.reversal_of_transaction_id
FROM public.transactions t JOIN public.accounts a ON a.id = t.source_account_id
WHERE t.status = 'completed'
  AND (t.destination_account_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.accounts d WHERE d.id = t.destination_account_id AND d.user_id = a.user_id
  ));

CREATE FUNCTION public.set_insights_category(p_actor UUID,p_transaction UUID,p_category TEXT)
RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $category$
    WITH changed AS (
        INSERT INTO public.insights_categories(owner_id,transaction_id,category)
        SELECT p_actor,o.id,p_category FROM public.insights_banking_outflows o
        WHERE o.id = p_transaction AND o.user_id = p_actor AND o.reversal_of_transaction_id IS NULL
        ON CONFLICT (owner_id,transaction_id) DO UPDATE SET category = EXCLUDED.category
        RETURNING 1
    ) SELECT EXISTS (SELECT 1 FROM changed)
$category$;

CREATE FUNCTION public.set_insights_budget(p_actor UUID,p_month DATE,p_currency CHAR(3),p_category TEXT,p_amount NUMERIC)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $budget$
BEGIN
    PERFORM public.validate_active_currency(p_currency);
    PERFORM public.validate_currency_precision(p_amount,p_currency);
    INSERT INTO public.insights_budgets(owner_id,month,currency,category,amount)
    VALUES(p_actor,p_month,p_currency,p_category,p_amount)
    ON CONFLICT(owner_id,month,currency,category) DO UPDATE SET amount = EXCLUDED.amount;
END;
$budget$;

CREATE FUNCTION public.read_insights(p_actor UUID,p_month DATE)
RETURNS TABLE(currency CHAR(3),category TEXT,gross TEXT,reversed TEXT,budget TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $insights$
    WITH spend AS (
        SELECT o.currency,COALESCE(c.category,o.category) AS category,sum(o.amount) AS spent,
               COALESCE(sum(o.amount) FILTER (WHERE r.id IS NOT NULL),0) AS returned
        FROM public.insights_banking_outflows o
        LEFT JOIN public.insights_categories c ON c.owner_id = o.user_id AND c.transaction_id = o.id
        LEFT JOIN public.transactions r ON r.reversal_of_transaction_id = o.id AND r.status = 'completed'
            AND r.completed_at < ((p_month + INTERVAL '1 month') AT TIME ZONE 'UTC')
        WHERE o.user_id = p_actor AND o.reversal_of_transaction_id IS NULL
            AND o.completed_at >= (p_month::TIMESTAMP AT TIME ZONE 'UTC')
            AND o.completed_at < ((p_month + INTERVAL '1 month') AT TIME ZONE 'UTC')
        GROUP BY o.currency,COALESCE(c.category,o.category)
    ), plans AS (
        SELECT b.currency,b.category,b.amount FROM public.insights_budgets b
        WHERE b.owner_id = p_actor AND b.month = p_month
    )
    SELECT COALESCE(s.currency,p.currency),COALESCE(s.category,p.category),
           COALESCE(s.spent,0)::TEXT,COALESCE(s.returned,0)::TEXT,p.amount::TEXT
    FROM spend s FULL JOIN plans p USING (currency,category) ORDER BY 1,2
$insights$;

CREATE TABLE public.simulated_cards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    account_id UUID NOT NULL REFERENCES public.accounts(id),
    label TEXT NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 60),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
    spending_limit NUMERIC NOT NULL CHECK (spending_limit > 0 AND spending_limit < 1000000000000000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX simulated_cards_owner ON public.simulated_cards(owner_id,created_at DESC);

CREATE FUNCTION public.create_simulated_card(p_actor UUID,p_account UUID,p_label TEXT,p_limit NUMERIC)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $card$
DECLARE a public.accounts;
        new_id UUID;
BEGIN
    SELECT * INTO a FROM public.accounts WHERE id = p_account AND user_id = p_actor AND is_active FOR SHARE;
    IF NOT FOUND OR NOT public.is_customer_service_eligible(p_actor,'CARD_ISSUANCE') THEN
        RAISE EXCEPTION 'Card issuance unavailable' USING ERRCODE = 'PD003';
    END IF;
    PERFORM public.validate_active_currency(a.currency);
    PERFORM public.validate_currency_precision(p_limit,a.currency);
    INSERT INTO public.simulated_cards(owner_id,account_id,label,spending_limit)
    VALUES(p_actor,p_account,btrim(p_label),p_limit) RETURNING id INTO new_id;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,status)
    VALUES(p_actor,'SIMULATED_CARD_ISSUED','simulated_card',new_id,'success');
    RETURN new_id;
END;
$card$;

CREATE FUNCTION public.list_simulated_cards(p_actor UUID)
RETURNS TABLE(id UUID,label TEXT,status TEXT,currency CHAR(3),spending_limit TEXT,created_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $cards$
    SELECT c.id,c.label,c.status,a.currency,c.spending_limit::TEXT,c.created_at
    FROM public.simulated_cards c JOIN public.accounts a ON a.id = c.account_id
    WHERE c.owner_id = p_actor ORDER BY c.created_at DESC LIMIT 100
$cards$;

CREATE FUNCTION public.update_simulated_card(p_actor UUID,p_id UUID,p_status TEXT,p_limit NUMERIC)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $control$
DECLARE card public.simulated_cards;
        account_currency CHAR(3);
BEGIN
    SELECT * INTO card FROM public.simulated_cards WHERE id = p_id AND owner_id = p_actor FOR UPDATE;
    IF NOT FOUND OR card.status = 'closed' THEN RETURN FALSE; END IF;
    SELECT currency INTO STRICT account_currency FROM public.accounts WHERE id = card.account_id;
    IF p_limit IS NOT NULL THEN PERFORM public.validate_currency_precision(p_limit,account_currency); END IF;
    UPDATE public.simulated_cards SET status = COALESCE(p_status,status),spending_limit = COALESCE(p_limit,spending_limit)
    WHERE id = card.id;
    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_CARD_UPDATED','simulated_card',card.id,
           jsonb_build_object('status',COALESCE(p_status,card.status),'limitChanged',p_limit IS NOT NULL),'success');
    RETURN TRUE;
END;
$control$;

CREATE TABLE public.pay_merchants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.users(id),
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
    active BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE public.pay_checkout_intents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id UUID NOT NULL REFERENCES public.pay_merchants(id),
    request_key UUID NOT NULL,
    currency CHAR(3) NOT NULL REFERENCES public.currencies(code),
    amount NUMERIC NOT NULL CHECK(amount > 0 AND amount < 1000000000000000),
    mode TEXT NOT NULL CHECK(mode IN ('checkout','link','qr','invoice','protected_purchase','protected_milestone')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp() + INTERVAL '30 minutes',
    UNIQUE (merchant_id,request_key)
);
CREATE TRIGGER pay_intent_immutable BEFORE UPDATE OR DELETE ON public.pay_checkout_intents
FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE FUNCTION public.create_pay_checkout_intent(p_actor UUID,p_merchant UUID,p_key UUID,p_currency CHAR(3),p_amount NUMERIC,p_mode TEXT)
RETURNS public.pay_checkout_intents LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $checkout$
DECLARE i public.pay_checkout_intents;
BEGIN
    PERFORM 1 FROM public.pay_merchants WHERE id = p_merchant AND owner_id = p_actor AND active FOR UPDATE;
    IF NOT FOUND OR NOT public.is_customer_service_eligible(p_actor,'MERCHANT_PAYMENT') THEN
        RAISE EXCEPTION 'Merchant checkout unavailable' USING ERRCODE = 'PD003';
    END IF;
    PERFORM public.validate_active_currency(p_currency);
    PERFORM public.validate_currency_precision(p_amount,p_currency);
    SELECT * INTO i FROM public.pay_checkout_intents WHERE merchant_id = p_merchant AND request_key = p_key;
    IF FOUND THEN
        IF ROW(i.currency,i.amount,i.mode) IS DISTINCT FROM ROW(p_currency,p_amount,p_mode) THEN
            RAISE EXCEPTION 'Checkout request conflict' USING ERRCODE = 'PD004';
        END IF;
        RETURN i;
    END IF;
    INSERT INTO public.pay_checkout_intents(merchant_id,request_key,currency,amount,mode)
    VALUES(p_merchant,p_key,p_currency,p_amount,p_mode) RETURNING * INTO i;
    RETURN i;
END;
$checkout$;

CREATE FUNCTION public.list_pay_checkout_intents(p_actor UUID)
RETURNS SETOF public.pay_checkout_intents LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $items$
    SELECT i.* FROM public.pay_checkout_intents i JOIN public.pay_merchants m ON m.id = i.merchant_id
    WHERE m.owner_id = p_actor ORDER BY i.created_at DESC LIMIT 100
$items$;

REVOKE ALL ON public.insights_budgets,public.insights_categories,public.insights_banking_outflows,
    public.simulated_cards,public.pay_merchants,public.pay_checkout_intents FROM PUBLIC,fintrans_app;
REVOKE ALL ON FUNCTION public.set_insights_category(UUID,UUID,TEXT),public.set_insights_budget(UUID,DATE,CHAR,TEXT,NUMERIC),
    public.read_insights(UUID,DATE),public.create_simulated_card(UUID,UUID,TEXT,NUMERIC),public.list_simulated_cards(UUID),
    public.update_simulated_card(UUID,UUID,TEXT,NUMERIC),public.create_pay_checkout_intent(UUID,UUID,UUID,CHAR,NUMERIC,TEXT),
    public.list_pay_checkout_intents(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_insights_category(UUID,UUID,TEXT),public.set_insights_budget(UUID,DATE,CHAR,TEXT,NUMERIC),
    public.read_insights(UUID,DATE),public.create_simulated_card(UUID,UUID,TEXT,NUMERIC),public.list_simulated_cards(UUID),
    public.update_simulated_card(UUID,UUID,TEXT,NUMERIC),public.create_pay_checkout_intent(UUID,UUID,UUID,CHAR,NUMERIC,TEXT),
    public.list_pay_checkout_intents(UUID) TO fintrans_app;

COMMIT;
