\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $verify$
DECLARE item RECORD;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.remittance_outcomes WHERE outcome = 'paid')
       OR NOT EXISTS (SELECT 1 FROM public.remittance_outcomes WHERE outcome = 'failed_refunded')
       OR NOT EXISTS (SELECT 1 FROM public.connect_funding_settlements) THEN
        RAISE EXCEPTION 'Run payout, refund and Connect settlement tests first';
    END IF;

    FOR item IN
        SELECT id, 'initiation' AS stage FROM public.remittance_transfers
        UNION ALL SELECT transfer_id, outcome FROM public.remittance_outcomes
        UNION ALL SELECT id, 'payout_funding' FROM public.remittance_payout_funding
        UNION ALL SELECT s.intent_id, 'external_funding' FROM public.connect_funding_settlements s
            JOIN public.connect_funding_intents i ON i.id = s.intent_id WHERE method <> 'fintrans_banking'
    LOOP
        PERFORM public.assert_remittance_postings(item.id,item.stage);
    END LOOP;

    IF EXISTS (
        WITH funds AS (
            SELECT currency,sum(amount) AS amount FROM public.remittance_payout_funding GROUP BY currency
        ), holds AS (
            SELECT q.destination_currency AS currency,sum(q.destination_credit) AS amount
            FROM public.remittance_transfers t JOIN public.remittance_quotes q ON q.id = t.quote_id
            LEFT JOIN public.remittance_outcomes e ON e.transfer_id = t.id
            WHERE e.outcome IS DISTINCT FROM 'failed_refunded'
            GROUP BY q.destination_currency
        )
        SELECT 1 FROM public.remittance_payout_reserves r
        LEFT JOIN funds USING (currency) LEFT JOIN holds USING (currency)
        WHERE r.available IS DISTINCT FROM COALESCE(funds.amount,0) - COALESCE(holds.amount,0)
    ) THEN RAISE EXCEPTION 'Payout reserve does not reconcile'; END IF;

    IF EXISTS (
        WITH expected AS (
            SELECT t.owner_id,q.source_currency,p.kind,p.start_date,sum(q.total_debit) AS amount,count(*) AS count
            FROM public.remittance_transfers t JOIN public.remittance_quotes q ON q.id = t.quote_id
            CROSS JOIN LATERAL (VALUES ('daily',(t.initiated_at AT TIME ZONE 'UTC')::DATE),
              ('monthly',date_trunc('month',t.initiated_at AT TIME ZONE 'UTC')::DATE)) p(kind,start_date)
            GROUP BY t.owner_id,q.source_currency,p.kind,p.start_date
        )
        SELECT 1 FROM expected e FULL JOIN (
            SELECT * FROM public.customer_transaction_limit_usage WHERE service_code = 'INTERNATIONAL_TRANSFER'
        ) a ON (a.user_id,a.currency,a.period_type,a.period_start) = (e.owner_id,e.source_currency,e.kind,e.start_date)
        WHERE e.amount IS DISTINCT FROM a.consumed_amount OR e.count IS DISTINCT FROM a.transaction_count
    ) THEN RAISE EXCEPTION 'Remittance allowance does not reconcile'; END IF;

    IF EXISTS (
        SELECT 1 FROM public.connect_funding_settlements s
        JOIN public.connect_funding_intents i ON i.id = s.intent_id
        JOIN public.transactions t ON t.id = s.transaction_id
        LEFT JOIN public.connect_provider_events e ON e.intent_id = i.id
        WHERE t.status <> 'completed' OR t.amount <> i.amount OR t.currency <> i.currency
           OR t.destination_account_id <> i.account_id
           OR t.source_account_id IS DISTINCT FROM i.source_account_id
           OR (i.method <> 'fintrans_banking' AND e.outcome IS DISTINCT FROM 'confirmed')
    ) THEN RAISE EXCEPTION 'Funding settlement does not reconcile'; END IF;

    RAISE NOTICE 'Remittance payouts, reserves, refunds, allowances and Connect funding reconciled';
END;
$verify$;

COMMIT;
