\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised Pay split migration'; END IF;
END;
$guard$;

ALTER TABLE public.pay_dispute_reviews DROP CONSTRAINT pay_dispute_reviews_outcome_check;
ALTER TABLE public.pay_dispute_reviews ADD COLUMN refund_amount NUMERIC;
ALTER TABLE public.pay_dispute_reviews ADD CHECK (
    (outcome IN ('refund','release') AND refund_amount IS NULL) OR
    (outcome='split' AND refund_amount IS NOT NULL AND refund_amount>0)
);
ALTER TABLE public.pay_postings DROP CONSTRAINT pay_postings_stage_check;
ALTER TABLE public.pay_postings ADD CHECK(stage IN ('capture','release','refund','settle','split_refund'));

CREATE OR REPLACE FUNCTION public.expected_pay_posting(p_operation UUID,p_stage TEXT)
RETURNS TABLE(operation_id UUID,stage TEXT,currency CHAR(3),debit_account UUID,credit_account UUID,amount NUMERIC)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp
AS $posting$
    SELECT o.id,p_stage,i.currency,
      CASE p_stage WHEN 'capture' THEN payer.id WHEN 'release' THEN protected.id WHEN 'settle' THEN merchant.id WHEN 'split_refund' THEN merchant.id
        ELSE CASE WHEN release.id IS NOT NULL THEN merchant.id ELSE holding.id END END,
      CASE p_stage WHEN 'capture' THEN holding.id WHEN 'release' THEN merchant.id
        WHEN 'settle' THEN payout.id ELSE payer.id END,CASE p_stage WHEN 'split_refund' THEN r.refund_amount
           WHEN 'settle' THEN i.amount-coalesce(r.refund_amount,0) ELSE i.amount END
    FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
    JOIN public.ledger_accounts payer ON payer.account_id = o.source_account_id AND payer.currency = i.currency
    JOIN public.ledger_accounts holding ON holding.currency = i.currency AND holding.system_account_type =
        CASE WHEN i.mode IN ('protected_purchase','protected_milestone') THEN 'protected_hold' ELSE 'merchant_payable' END
    JOIN public.ledger_accounts merchant ON merchant.currency = i.currency AND merchant.system_account_type = 'merchant_payable'
    JOIN public.ledger_accounts protected ON protected.currency = i.currency AND protected.system_account_type = 'protected_hold'
    LEFT JOIN public.pay_operation_actions current_action ON current_action.operation_id = o.id AND current_action.action = p_stage
    LEFT JOIN public.pay_operation_actions release ON release.operation_id = o.id AND release.action = 'release'
    LEFT JOIN public.ledger_accounts payout ON payout.account_id = current_action.payout_account_id AND payout.currency = i.currency
    LEFT JOIN public.pay_dispute_reviews r ON r.operation_id=o.id AND r.outcome='split'
    LEFT JOIN public.pay_dispute_approvals approved ON approved.operation_id=r.operation_id
    WHERE o.id = p_operation AND (p_stage = 'capture' OR current_action.id IS NOT NULL
        OR (p_stage='split_refund' AND release.id IS NOT NULL AND approved.operation_id IS NOT NULL))
$posting$;

CREATE OR REPLACE FUNCTION public.apply_pay_action(p_actor UUID,p_id UUID,p_action TEXT,p_account UUID,p_reference TEXT)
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
        UPDATE public.accounts SET balance = balance + i.amount - coalesce((
            SELECT amount FROM public.pay_postings WHERE operation_id=o.id AND stage='split_refund'
        ),0),updated_at = clock_timestamp()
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

CREATE OR REPLACE FUNCTION public.guard_disputed_pay_action()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp
AS $guard$
BEGIN
    IF EXISTS (SELECT 1 FROM public.pay_disputes WHERE operation_id=NEW.operation_id)
       AND NOT EXISTS (
           SELECT 1 FROM public.pay_dispute_approvals a
           JOIN public.pay_dispute_reviews r USING (operation_id)
           WHERE a.operation_id=NEW.operation_id
             AND (r.outcome=NEW.action OR (r.outcome IN ('release','split') AND NEW.action='settle')
                  OR (r.outcome='split' AND NEW.action='release'))
       )
    THEN RAISE EXCEPTION 'Payment disputed' USING ERRCODE='PD004'; END IF;
    RETURN NEW;
END;
$guard$;

CREATE OR REPLACE FUNCTION public.process_pay_dispute(p_actor UUID,p_operation UUID,p_step TEXT,p_outcome TEXT,p_refund NUMERIC)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $process$
DECLARE operation public.pay_operations;
        merchant UUID;
        payment_mode TEXT;
        principal NUMERIC;
        payment_currency CHAR(3);
        review public.pay_dispute_reviews;
BEGIN
    -- Pay actions lock this same row before attempting any ledger posting.
    SELECT * INTO operation FROM public.pay_operations WHERE id=p_operation FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003'; END IF;
    SELECT m.owner_id,i.mode,i.amount,i.currency INTO STRICT merchant,payment_mode,principal,payment_currency
    FROM public.pay_checkout_intents i JOIN public.pay_merchants m ON m.id=i.merchant_id
    WHERE i.id=operation.intent_id;
    IF payment_mode NOT IN ('protected_purchase','protected_milestone') THEN
        RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003';
    END IF;

    IF p_step='open' THEN
        IF p_actor IS DISTINCT FROM operation.payer_id AND p_actor IS DISTINCT FROM merchant THEN
            RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003';
        END IF;
        IF EXISTS (SELECT 1 FROM public.pay_disputes WHERE operation_id=p_operation) THEN RETURN; END IF;
        IF EXISTS (SELECT 1 FROM public.pay_operation_actions
            WHERE operation_id=p_operation AND action IN ('settle','refund')) THEN
            RAISE EXCEPTION 'Payment already final' USING ERRCODE='PD004';
        END IF;
        INSERT INTO public.pay_disputes(operation_id,opened_by) VALUES(p_operation,p_actor);
    ELSIF p_step IN ('review','approve') THEN
        IF p_actor IN (operation.payer_id,merchant) OR NOT EXISTS (
            SELECT 1 FROM public.pay_dispute_authorities a JOIN public.users u ON u.id=a.user_id
            WHERE a.user_id=p_actor AND u.role='admin' AND u.is_active
              AND a.capacity=CASE WHEN p_step='review' THEN 'reviewer' ELSE 'approver' END
        ) OR NOT EXISTS (SELECT 1 FROM public.pay_disputes WHERE operation_id=p_operation) THEN
            RAISE EXCEPTION 'Dispute unavailable' USING ERRCODE='PD003';
        END IF;
        SELECT * INTO review FROM public.pay_dispute_reviews WHERE operation_id=p_operation;
        IF p_step='review' THEN
            IF p_outcome IS NULL OR p_outcome NOT IN ('release','refund','split') OR (p_outcome='split') IS DISTINCT FROM (p_refund IS NOT NULL) THEN
                RAISE EXCEPTION 'Invalid dispute decision' USING ERRCODE='22023';
            END IF;
            IF p_outcome='split' THEN
                PERFORM public.validate_currency_precision(p_refund,payment_currency);
                IF p_refund<=0 OR p_refund>=principal THEN
                    RAISE EXCEPTION 'Split must allocate positive shares' USING ERRCODE='22023';
                END IF;
            END IF;
            IF review.operation_id IS NOT NULL THEN
                IF review.reviewer_id=p_actor AND review.outcome=p_outcome AND review.refund_amount IS NOT DISTINCT FROM p_refund THEN RETURN; END IF;
                RAISE EXCEPTION 'Review already recorded' USING ERRCODE='PD004';
            END IF;
            INSERT INTO public.pay_dispute_reviews(operation_id,reviewer_id,outcome,refund_amount)
            VALUES(p_operation,p_actor,p_outcome,p_refund);
        ELSE
            IF review.operation_id IS NULL OR review.reviewer_id=p_actor THEN
                RAISE EXCEPTION 'Independent review required' USING ERRCODE='PD003';
            END IF;
            IF EXISTS (SELECT 1 FROM public.pay_dispute_approvals WHERE operation_id=p_operation AND approver_id=p_actor)
            THEN RETURN; END IF;
            IF EXISTS (SELECT 1 FROM public.pay_dispute_approvals WHERE operation_id=p_operation) THEN
                RAISE EXCEPTION 'Approval already recorded' USING ERRCODE='PD004';
            END IF;
            INSERT INTO public.pay_dispute_approvals(operation_id,approver_id) VALUES(p_operation,p_actor);
            IF review.outcome='refund' THEN
                PERFORM public.apply_pay_action(merchant,p_operation,'refund',NULL,NULL);
            ELSIF NOT EXISTS (SELECT 1 FROM public.pay_operation_actions
                WHERE operation_id=p_operation AND action='release') THEN
                PERFORM public.apply_pay_action(operation.payer_id,p_operation,'release',NULL,'DISPUTE-' || p_operation);
            END IF;
            IF review.outcome='split' THEN
                -- Restriction changes take this same account lock before updating their flags.
                PERFORM 1 FROM public.accounts WHERE id=operation.source_account_id FOR UPDATE;
                UPDATE public.accounts SET balance=balance+review.refund_amount,updated_at=clock_timestamp()
                WHERE id=operation.source_account_id AND user_id=operation.payer_id AND currency=payment_currency AND is_active
                  AND NOT EXISTS (SELECT 1 FROM public.account_restrictions
                      WHERE account_id=operation.source_account_id AND kind='regulatory' AND lifted_at IS NULL);
                IF NOT FOUND THEN RAISE EXCEPTION 'Refund account unavailable' USING ERRCODE='PD003'; END IF;
                INSERT INTO public.pay_postings
                SELECT * FROM public.expected_pay_posting(p_operation,'split_refund');
                IF NOT FOUND THEN RAISE EXCEPTION 'Split posting unavailable' USING ERRCODE='23514'; END IF;
            END IF;
        END IF;
    ELSE
        RAISE EXCEPTION 'Invalid dispute action' USING ERRCODE='22023';
    END IF;

    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_PAY_DISPUTE','pay_operation',p_operation,
        jsonb_strip_nulls(jsonb_build_object('step',p_step,'outcome',coalesce(p_outcome,review.outcome),'refund_amount',coalesce(p_refund,review.refund_amount))),'success');
    IF p_step IN ('open','approve') THEN
        INSERT INTO public.notifications(user_id,title,message,notification_type)
        SELECT recipient,'Protected payment dispute','A protected payment dispute was updated.','system'
        FROM (SELECT operation.payer_id AS recipient UNION SELECT merchant) recipients;
    END IF;
END;
$process$;

CREATE OR REPLACE FUNCTION public.get_pay_receipt(p_actor UUID,p_reference TEXT)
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
        CASE WHEN left(p_reference,5) = 'FT-V-' THEN coalesce(r.created_at,s.approved_at) ELSE o.completed_at END,
        trim(i.currency),trim(i.currency),CASE WHEN left(p_reference,5)='FT-V-' THEN coalesce(split.amount,i.amount)::TEXT ELSE i.amount::TEXT END,'0',
        CASE WHEN left(p_reference,5) = 'FT-P-' THEN i.amount::TEXT END,
        CASE WHEN left(p_reference,5) = 'FT-V-' THEN coalesce(split.amount,i.amount)::TEXT END,NULL::TEXT,
        '****' || right(a.account_number,4),NULL::TEXT,TRUE
    FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
    JOIN public.accounts a ON a.id = o.source_account_id
    JOIN public.users u ON u.id = o.payer_id
    LEFT JOIN public.pay_operation_actions r ON r.operation_id = o.id AND r.action = 'refund'
    LEFT JOIN public.pay_postings split ON split.operation_id=o.id AND split.stage='split_refund'
    LEFT JOIN public.pay_dispute_approvals s ON s.operation_id=split.operation_id
    WHERE o.id = substr(p_reference,6)::UUID AND o.payer_id = p_actor AND u.is_active
      AND (left(p_reference,5) = 'FT-P-' OR (left(p_reference,5) = 'FT-V-' AND (r.id IS NOT NULL OR split.operation_id IS NOT NULL)))
$receipt$;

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
        SELECT o.payer_id,m.owner_id AS merchant, capture.currency,capture.amount-coalesce(split.amount,0) AS amount,
               holding.system_account_type='protected_hold' AND release.operation_id IS NULL AS conditional
        FROM public.pay_operations o
        JOIN public.pay_checkout_intents i ON i.id=o.intent_id
        JOIN public.pay_merchants m ON m.id=i.merchant_id
        JOIN public.pay_postings capture ON capture.operation_id=o.id AND capture.stage='capture'
        JOIN public.ledger_accounts holding ON holding.id=capture.credit_account
        LEFT JOIN public.pay_postings release ON release.operation_id=o.id AND release.stage='release'
        LEFT JOIN public.pay_postings split ON split.operation_id=o.id AND split.stage='split_refund'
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

CREATE OR REPLACE FUNCTION public.process_pay_dispute(p_actor UUID,p_operation UUID,p_step TEXT,p_outcome TEXT)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $wrapper$ SELECT public.process_pay_dispute($1,$2,$3,$4,NULL::NUMERIC) $wrapper$;
REVOKE ALL ON FUNCTION public.process_pay_dispute(UUID,UUID,TEXT,TEXT,NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_pay_dispute(UUID,UUID,TEXT,TEXT,NUMERIC) TO fintrans_app;
COMMIT;
