\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test','fintrans_rollback_test','fintrans_migration_007_replay_test')
       OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid='public.users'::regclass))
    THEN RAISE EXCEPTION 'Unauthorised settled refund migration'; END IF;
END;
$guard$;

ALTER TABLE public.pay_postings DROP CONSTRAINT pay_postings_stage_check;
ALTER TABLE public.pay_postings ADD CHECK(stage IN ('capture','release','refund','settle','split_refund','settled_refund'));

CREATE TABLE public.settled_pay_refund_authorisations (
    operation_id UUID PRIMARY KEY REFERENCES public.settled_pay_cases(operation_id),
    merchant_id UUID NOT NULL REFERENCES public.users(id),
    amount NUMERIC NOT NULL CHECK (amount>0),
    authorised_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.settled_pay_refund_reviews (
    operation_id UUID PRIMARY KEY REFERENCES public.settled_pay_refund_authorisations(operation_id),
    reviewer_id UUID NOT NULL REFERENCES public.users(id),
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.settled_pay_refund_approvals (
    operation_id UUID PRIMARY KEY REFERENCES public.settled_pay_refund_reviews(operation_id),
    approver_id UUID NOT NULL REFERENCES public.users(id),
    approved_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
DO $immutable$
DECLARE table_name TEXT;
BEGIN
    FOREACH table_name IN ARRAY ARRAY['settled_pay_refund_authorisations','settled_pay_refund_reviews','settled_pay_refund_approvals'] LOOP
        EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,fintrans_app', table_name);
        EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_ledger_modification()',table_name);
        EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_financial_truncate()',table_name);
    END LOOP;
END;
$immutable$;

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
    UNION ALL
    SELECT o.id,'settled_refund',paid.currency,paid.credit_account,original.debit_account,a.amount
    FROM public.settled_pay_refund_authorisations a
    JOIN public.settled_pay_refund_approvals approved USING(operation_id)
    JOIN public.pay_operations o ON o.id=a.operation_id
    JOIN public.pay_postings paid ON paid.operation_id=o.id AND paid.stage='settle'
    JOIN public.pay_postings original ON original.operation_id=o.id AND original.stage='capture'
    WHERE p_stage='settled_refund' AND o.id=p_operation
$posting$;

CREATE FUNCTION public.process_settled_pay_refund(p_actor UUID,p_operation UUID,p_step TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $process$
DECLARE buyer UUID;
        merchant UUID;
        buyer_account UUID;
        merchant_account UUID;
        settled_amount NUMERIC;
        code CHAR(3);
        reviewer UUID;
        approver UUID;
        available NUMERIC;
        result TEXT;
BEGIN
    SELECT o.payer_id,m.owner_id,o.source_account_id,s.payout_account_id,paid.amount,paid.currency
    INTO buyer,merchant,buyer_account,merchant_account,settled_amount,code
    FROM public.settled_pay_cases c
    JOIN public.pay_operations o ON o.id=c.operation_id
    JOIN public.pay_checkout_intents i ON i.id=o.intent_id
    JOIN public.pay_merchants m ON m.id=i.merchant_id
    JOIN public.pay_operation_actions s ON s.operation_id=o.id AND s.action='settle'
    JOIN public.pay_postings paid ON paid.operation_id=o.id AND paid.stage='settle'
    JOIN public.users u ON u.id=p_actor AND u.is_active
    WHERE o.id=p_operation FOR UPDATE OF o;
    IF NOT FOUND OR buyer_account=merchant_account THEN
        RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='PD003';
    END IF;

    IF p_step='authorise' THEN
        IF p_actor<>merchant THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='PD003'; END IF;
        INSERT INTO public.settled_pay_refund_authorisations(operation_id,merchant_id,amount)
        VALUES(p_operation,merchant,settled_amount) ON CONFLICT DO NOTHING;
        IF NOT FOUND THEN RETURN 'authorised'; END IF;
        result := 'authorised';
    ELSIF p_step IN ('review','approve') THEN
        IF p_actor IN (buyer,merchant) OR NOT EXISTS (
            SELECT 1 FROM public.pay_dispute_authorities a JOIN public.users u ON u.id=a.user_id
            WHERE a.user_id=p_actor AND u.is_active AND u.role='admin'
            AND a.capacity=CASE WHEN p_step='review' THEN 'reviewer' ELSE 'approver' END
        ) OR NOT EXISTS (
            SELECT 1 FROM public.settled_pay_refund_authorisations a
            WHERE a.operation_id=p_operation AND a.merchant_id=merchant AND a.amount=settled_amount
        ) THEN RAISE EXCEPTION 'Refund unavailable' USING ERRCODE='PD003'; END IF;
        SELECT reviewer_id INTO reviewer FROM public.settled_pay_refund_reviews WHERE operation_id=p_operation;
        IF p_step='review' THEN
            IF reviewer=p_actor THEN RETURN 'reviewed'; END IF;
            IF reviewer IS NOT NULL THEN RAISE EXCEPTION 'Review already recorded' USING ERRCODE='PD004'; END IF;
            INSERT INTO public.settled_pay_refund_reviews(operation_id,reviewer_id) VALUES(p_operation,p_actor);
            result := 'reviewed';
        ELSE
            IF reviewer IS NULL OR reviewer=p_actor THEN
                RAISE EXCEPTION 'Independent review required' USING ERRCODE='PD003';
            END IF;
            SELECT approver_id INTO approver FROM public.settled_pay_refund_approvals WHERE operation_id=p_operation;
            IF approver IS NOT NULL AND approver<>p_actor THEN
                RAISE EXCEPTION 'Approval already recorded' USING ERRCODE='PD004';
            END IF;
            IF EXISTS (SELECT 1 FROM public.pay_postings WHERE operation_id=p_operation AND stage='settled_refund')
            THEN RETURN 'refunded'; END IF;

            PERFORM 1 FROM public.accounts WHERE id IN (buyer_account,merchant_account) ORDER BY id FOR UPDATE;
            SELECT balance INTO available FROM public.accounts
            WHERE id=merchant_account AND user_id=merchant AND currency=code AND is_active AND outgoing_restriction_count=0;
            IF available IS NULL OR NOT public.is_customer_service_eligible(merchant,'MERCHANT_SETTLEMENT')
               OR NOT EXISTS (SELECT 1 FROM public.accounts WHERE id=buyer_account AND user_id=buyer AND currency=code AND is_active)
               OR EXISTS (SELECT 1 FROM public.account_restrictions WHERE account_id=buyer_account
                          AND kind='regulatory' AND lifted_at IS NULL)
            THEN RAISE EXCEPTION 'Refund accounts ineligible' USING ERRCODE='PD003'; END IF;

            IF approver IS NULL THEN
                INSERT INTO public.settled_pay_refund_approvals(operation_id,approver_id) VALUES(p_operation,p_actor);
            END IF;
            IF available<settled_amount THEN
                IF approver IS NOT NULL THEN RETURN 'outstanding'; END IF;
                result := 'outstanding';
            ELSE
                UPDATE public.accounts SET balance=balance-settled_amount,updated_at=clock_timestamp() WHERE id=merchant_account;
                UPDATE public.accounts SET balance=balance+settled_amount,updated_at=clock_timestamp() WHERE id=buyer_account;
                INSERT INTO public.pay_postings SELECT * FROM public.expected_pay_posting(p_operation,'settled_refund');
                IF NOT FOUND THEN RAISE EXCEPTION 'Refund posting unavailable' USING ERRCODE='23514'; END IF;
                result := 'refunded';
            END IF;
        END IF;
    ELSE
        RAISE EXCEPTION 'Invalid refund action' USING ERRCODE='22023';
    END IF;

    INSERT INTO public.audit_logs(user_id,action,resource_type,resource_id,details,status)
    VALUES(p_actor,'SIMULATED_SETTLED_PAY_REFUND','pay_operation',p_operation,
        jsonb_build_object('step',p_step,'result',result,'amount',settled_amount),'success');
    IF p_step='approve' THEN
        INSERT INTO public.notifications(user_id,title,message,notification_type)
        SELECT recipient,'Settled payment refund',CASE WHEN result='outstanding'
            THEN 'An approved refund is awaiting eligible merchant funding.'
            ELSE 'The settled payment refund has posted.' END,'system'
        FROM (SELECT buyer AS recipient UNION SELECT merchant) recipients;
    END IF;
    RETURN result;
END;
$process$;
REVOKE ALL ON FUNCTION public.process_settled_pay_refund(UUID,UUID,TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.process_settled_pay_refund(UUID,UUID,TEXT) TO fintrans_app;

CREATE OR REPLACE FUNCTION public.get_pay_receipt(p_actor UUID,p_reference TEXT)
RETURNS TABLE (
    reference TEXT, transaction_id UUID, original_receipt TEXT, operation TEXT, status TEXT,
    completed_at TIMESTAMPTZ, source_currency TEXT, destination_currency TEXT, principal TEXT,
    fee TEXT, total_debit TEXT, destination_credit TEXT, rate TEXT,
    source_account TEXT, destination_account TEXT, simulated BOOLEAN
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $receipt$
    SELECT p_reference,o.id,CASE WHEN left(p_reference,5) IN ('FT-V-','FT-W-') THEN 'FT-P-' || o.id END,
        CASE WHEN left(p_reference,5) IN ('FT-V-','FT-W-') THEN 'payment_refund' ELSE 'payment_capture' END,
        CASE WHEN left(p_reference,5) IN ('FT-V-','FT-W-') THEN 'refunded' ELSE 'completed' END,
        CASE WHEN left(p_reference,5) IN ('FT-V-','FT-W-') THEN CASE WHEN returned.operation_id IS NOT NULL AND left(p_reference,5)='FT-W-'
            THEN resolution.created_at ELSE coalesce(r.created_at,s.approved_at) END ELSE o.completed_at END,
        trim(i.currency),trim(i.currency),CASE left(p_reference,5) WHEN 'FT-W-' THEN returned.amount::TEXT WHEN 'FT-V-' THEN coalesce(split.amount,i.amount)::TEXT ELSE i.amount::TEXT END,'0',
        CASE WHEN left(p_reference,5) = 'FT-P-' THEN i.amount::TEXT END,
        CASE WHEN left(p_reference,5) IN ('FT-V-','FT-W-') THEN CASE WHEN left(p_reference,5)='FT-W-' THEN returned.amount ELSE coalesce(split.amount,i.amount) END::TEXT END,NULL::TEXT,
        '****' || right(a.account_number,4),NULL::TEXT,TRUE
    FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
    JOIN public.accounts a ON a.id = o.source_account_id
    JOIN public.users u ON u.id = o.payer_id
    LEFT JOIN public.pay_operation_actions r ON r.operation_id = o.id AND r.action = 'refund'
    LEFT JOIN public.pay_postings split ON split.operation_id=o.id AND split.stage='split_refund'
    LEFT JOIN public.pay_dispute_approvals s ON s.operation_id=split.operation_id
    LEFT JOIN public.pay_postings returned ON returned.operation_id=o.id AND returned.stage='settled_refund'
    LEFT JOIN LATERAL (
        SELECT created_at FROM public.audit_logs
        WHERE resource_id=o.id AND action='SIMULATED_SETTLED_PAY_REFUND' AND details->>'result'='refunded'
        ORDER BY created_at LIMIT 1
    ) resolution ON returned.operation_id IS NOT NULL
    WHERE o.id = substr(p_reference,6)::UUID AND o.payer_id = p_actor AND u.is_active
      AND (left(p_reference,5) = 'FT-P-' OR (left(p_reference,5)='FT-V-' AND (r.id IS NOT NULL OR split.operation_id IS NOT NULL))
           OR (left(p_reference,5)='FT-W-' AND returned.operation_id IS NOT NULL))
$receipt$;
COMMIT;
