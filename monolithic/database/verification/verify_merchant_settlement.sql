\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $verify$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE action = 'refund')
       OR NOT EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE action = 'release')
       OR NOT EXISTS (SELECT 1 FROM public.pay_operation_actions WHERE action = 'settle')
    THEN RAISE EXCEPTION 'Run protected settlement and refund fixtures first'; END IF;

    IF EXISTS (
        WITH stages AS (
            SELECT id,payer_id,'capture' AS action FROM public.pay_operations
            UNION ALL SELECT operation_id,actor_id,action FROM public.pay_operation_actions
            UNION ALL
            SELECT r.operation_id,a.approver_id,'split_refund'
            FROM public.pay_dispute_reviews r
            JOIN public.pay_dispute_approvals a USING(operation_id)
            WHERE r.outcome='split'
            UNION ALL
            SELECT DISTINCT resource_id,user_id,'settled_refund'
            FROM public.audit_logs WHERE action='SIMULATED_SETTLED_PAY_REFUND' AND details->>'result'='refunded'
        ), expected AS (
            SELECT e.* FROM stages s CROSS JOIN LATERAL public.expected_pay_posting(s.id,s.action) e
        )
        (SELECT * FROM expected EXCEPT SELECT * FROM public.pay_postings)
        UNION ALL (SELECT * FROM public.pay_postings EXCEPT SELECT * FROM expected)
    ) THEN RAISE EXCEPTION 'Merchant postings mismatch'; END IF;

    IF EXISTS (
        WITH expected AS (
            SELECT i.currency,
                CASE WHEN i.mode IN ('protected_purchase','protected_milestone') AND r.id IS NULL
                     THEN 'protected_hold' ELSE 'merchant_payable' END AS kind,
                sum(i.amount-coalesce(s.amount,0)) AS balance
            FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
            LEFT JOIN public.pay_operation_actions r ON r.operation_id = o.id AND r.action = 'release'
            LEFT JOIN public.pay_postings s ON s.operation_id=o.id AND s.stage='split_refund'
            WHERE NOT EXISTS (
                SELECT 1 FROM public.pay_operation_actions WHERE operation_id = o.id AND action IN ('refund','settle')
            )
            GROUP BY 1,2
        ), actual AS (
            SELECT a.currency,a.system_account_type AS kind,COALESCE(sum(
                CASE WHEN a.id = p.credit_account THEN p.amount ELSE -p.amount END),0) AS balance
            FROM public.ledger_accounts a
            LEFT JOIN public.pay_postings p ON a.id IN (p.credit_account,p.debit_account)
            WHERE a.system_account_type IN ('merchant_payable','protected_hold')
            GROUP BY 1,2
        )
        SELECT 1 FROM expected e FULL JOIN actual a USING(currency,kind)
        WHERE COALESCE(e.balance,0) IS DISTINCT FROM COALESCE(a.balance,0)
    ) THEN RAISE EXCEPTION 'Merchant payables or protected holds do not reconcile'; END IF;

    IF EXISTS (
        WITH totals AS (
            SELECT o.payer_id,i.currency,s.service,w.kind,w.start_date,sum(i.amount) AS amount,count(*) AS count
            FROM public.pay_operations o JOIN public.pay_checkout_intents i ON i.id = o.intent_id
            CROSS JOIN LATERAL (VALUES
                (CASE WHEN i.mode IN ('protected_purchase','protected_milestone') THEN 'PROTECTED_PAYMENT' ELSE 'MERCHANT_PAYMENT' END),
                (CASE WHEN o.card_id IS NOT NULL THEN 'CARD_PAYMENT' END)
            ) s(service)
            CROSS JOIN LATERAL (VALUES
                ('daily',(o.completed_at AT TIME ZONE 'UTC')::DATE),
                ('monthly',date_trunc('month',o.completed_at AT TIME ZONE 'UTC')::DATE)
            ) w(kind,start_date)
            WHERE s.service IS NOT NULL
            GROUP BY o.payer_id,i.currency,s.service,w.kind,w.start_date
        )
        SELECT 1 FROM totals t FULL JOIN (
            SELECT * FROM public.customer_transaction_limit_usage
            WHERE service_code IN ('MERCHANT_PAYMENT','PROTECTED_PAYMENT','CARD_PAYMENT')
        ) u ON (u.user_id,u.currency,u.service_code,u.period_type,u.period_start)
            = (t.payer_id,t.currency,t.service,t.kind,t.start_date)
        WHERE t.amount IS DISTINCT FROM u.consumed_amount OR t.count IS DISTINCT FROM u.transaction_count
    ) THEN RAISE EXCEPTION 'Merchant or card allowance mismatch'; END IF;

    RAISE NOTICE 'Merchant captures, payables, protected holds and allowances reconciled';
END;
$verify$;
COMMIT;
