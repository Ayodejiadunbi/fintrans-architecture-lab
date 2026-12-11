\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $verify$
DECLARE
    operation UUID;
    operation_count BIGINT;
BEGIN
    SELECT count(*) INTO operation_count FROM public.fx_operations;
    IF operation_count = 0 OR NOT EXISTS (SELECT 1 FROM public.fx_operations WHERE kind = 'reversal') THEN
        RAISE EXCEPTION 'Run funding, conversion and reversal tests before FX reconciliation';
    END IF;
    FOR operation IN SELECT id FROM public.fx_operations LOOP
        PERFORM public.verify_fx_operation(operation);
    END LOOP;

    IF EXISTS (
        WITH movements AS (
            SELECT source_currency AS currency,
                   CASE kind WHEN 'reversal' THEN -principal ELSE principal END AS amount
            FROM public.fx_operations
            UNION ALL
            SELECT destination_currency,
                   CASE kind WHEN 'reversal' THEN destination_credit ELSE -destination_credit END
            FROM public.fx_operations WHERE kind <> 'funding'
        ), balances AS (
            SELECT currency, sum(amount) AS available FROM movements GROUP BY currency
        )
        SELECT 1 FROM public.fx_treasury_reserves r
        FULL JOIN balances b USING (currency)
        WHERE r.available IS DISTINCT FROM COALESCE(b.available, 0)
    ) THEN
        RAISE EXCEPTION 'FX treasury reserves do not reconcile';
    END IF;

    IF EXISTS (
        WITH allowance AS (
            SELECT o.customer_id, o.source_currency, period.kind, period.start_date,
                   sum(o.total_debit) AS amount, count(*) AS transactions
            FROM public.fx_operations o
            JOIN public.fx_allowance_consumptions c ON c.operation_id = o.id
            CROSS JOIN LATERAL (VALUES
                ('daily', (c.consumed_at AT TIME ZONE 'UTC')::DATE),
                ('monthly', date_trunc('month', c.consumed_at AT TIME ZONE 'UTC')::DATE)
            ) AS period(kind, start_date)
            WHERE o.kind = 'conversion'
            GROUP BY o.customer_id, o.source_currency, period.kind, period.start_date
        )
        SELECT 1 FROM allowance a FULL JOIN (
            SELECT * FROM public.customer_transaction_limit_usage WHERE service_code = 'CURRENCY_EXCHANGE'
        ) u ON (a.customer_id, a.source_currency, a.kind, a.start_date)
             = (u.user_id, u.currency, u.period_type, u.period_start)
        WHERE a.amount IS DISTINCT FROM u.consumed_amount OR a.transactions IS DISTINCT FROM u.transaction_count
    ) THEN
        RAISE EXCEPTION 'FX allowance does not reconcile';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.fx_quote_claims c LEFT JOIN public.fx_operations o
            ON o.quote_id = c.quote_id AND o.kind = 'conversion'
        WHERE o.id IS NULL
    ) THEN
        RAISE EXCEPTION 'Unsettled quote claim';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.fx_operations o
        WHERE o.kind IN ('funding', 'reversal')
          AND NOT EXISTS (
              SELECT 1 FROM public.audit_logs a WHERE a.resource_id = o.id AND a.user_id = o.actor_id
                AND a.action = CASE o.kind WHEN 'funding' THEN 'FX_SIMULATED_FUNDING' ELSE 'FX_REVERSAL' END
                AND a.status = 'success'
          )
    ) THEN
        RAISE EXCEPTION 'Missing FX administrative audit record';
    END IF;

    RAISE NOTICE 'FX reconciliation passed for % operations and all reserve currencies', operation_count;
END;
$verify$;

COMMIT;
