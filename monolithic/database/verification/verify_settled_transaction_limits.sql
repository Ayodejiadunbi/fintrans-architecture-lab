\set ON_ERROR_STOP on

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $verify$
DECLARE
    v_transactions INTEGER;
    v_usage_rows INTEGER;
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test', 'fintrans_rollback_test') THEN
        RAISE EXCEPTION 'Expected an isolated integration database';
    END IF;

    -- Run against a fresh integration suite database. Historical cutover
    -- usage is reconciled independently during migration 018.
    IF EXISTS (SELECT 1 FROM public.historical_transaction_limit_attributions) THEN
        RAISE EXCEPTION 'Expected a fresh integration baseline without historical usage';
    END IF;

    SELECT count(*) INTO v_transactions
    FROM public.transactions
    WHERE status = 'completed' AND reversal_of_transaction_id IS NULL;

    IF v_transactions = 0 THEN
        RAISE EXCEPTION 'Run financial integration tests before this verification';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.transactions t
        FULL JOIN public.transaction_limit_consumptions c ON c.transaction_id = t.id
        WHERE (c.transaction_id IS NOT NULL) IS DISTINCT FROM
              COALESCE(t.status = 'completed' AND t.reversal_of_transaction_id IS NULL, FALSE)
           OR (c.transaction_id IS NOT NULL AND (
                c.amount IS DISTINCT FROM t.amount
                OR c.currency IS DISTINCT FROM t.currency
                OR c.consumed_at > t.completed_at
                OR c.daily_period_start IS DISTINCT FROM (t.completed_at AT TIME ZONE 'UTC')::DATE
                OR c.monthly_period_start IS DISTINCT FROM date_trunc('month', t.completed_at AT TIME ZONE 'UTC')::DATE
           ))
    ) THEN
        RAISE EXCEPTION 'Transaction and allowance consumption records differ';
    END IF;

    IF EXISTS (
        WITH expected AS (
            SELECT c.user_id, c.service_code, c.currency,
                   period.period_type, period.period_start,
                   sum(c.amount) AS consumed_amount, count(*) AS transaction_count
            FROM public.transaction_limit_consumptions c
            CROSS JOIN LATERAL (VALUES
                ('daily', c.daily_period_start),
                ('monthly', c.monthly_period_start)
            ) AS period(period_type, period_start)
            GROUP BY c.user_id, c.service_code, c.currency, period.period_type, period.period_start
        )
        SELECT 1 FROM expected e
        FULL JOIN (SELECT * FROM public.customer_transaction_limit_usage
                   WHERE service_code NOT IN ('CURRENCY_EXCHANGE','INTERNATIONAL_TRANSFER','MERCHANT_PAYMENT','PROTECTED_PAYMENT','CARD_PAYMENT')) u
            USING (user_id, service_code, currency, period_type, period_start)
        WHERE e.consumed_amount IS DISTINCT FROM u.consumed_amount
           OR e.transaction_count IS DISTINCT FROM u.transaction_count
    ) THEN
        RAISE EXCEPTION 'Daily or monthly usage differs from consumption records';
    END IF;

    SELECT count(*) INTO v_usage_rows FROM public.customer_transaction_limit_usage;
    RAISE NOTICE 'Reconciled % completed original transactions and % daily/monthly usage rows',
        v_transactions, v_usage_rows;
END;
$verify$;

COMMIT;
