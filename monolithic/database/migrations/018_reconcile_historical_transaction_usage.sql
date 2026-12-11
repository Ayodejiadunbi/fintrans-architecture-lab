-- Migration 018: Historical transaction usage reconciliation.
-- Academic simulation only.
-- Historical attribution does not establish regulatory approval.

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) OR CURRENT_USER <> 'ayodejiadunbi'
       OR inet_server_port() IS DISTINCT FROM 5433
    THEN
        RAISE EXCEPTION 'Unauthorised migration environment';
    END IF;
END;
$guard$;

LOCK TABLE
    public.accounts,
    public.transactions,
    public.customer_transaction_limit_usage,
    public.transaction_limit_consumptions,
    public.transaction_limit_policies
IN SHARE ROW EXCLUSIVE MODE;

DO $guard$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.customer_transaction_limit_usage
    ) OR EXISTS (
        SELECT 1 FROM public.transaction_limit_consumptions
    ) OR EXISTS (
        SELECT 1 FROM public.transaction_limit_policies
    ) THEN
        RAISE EXCEPTION 'Unexpected reconciliation baseline';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.transactions
        WHERE status = 'pending'
    ) THEN
        RAISE EXCEPTION 'Pending transactions prevent safe cutover';
    END IF;
END;
$guard$;

CREATE TEMP TABLE historical_cutover
ON COMMIT DROP AS
SELECT clock_timestamp() AS cutover_at;

CREATE TABLE public.historical_transaction_limit_attributions (
    transaction_id UUID PRIMARY KEY
        REFERENCES public.transactions(id) ON DELETE RESTRICT,

    account_id UUID NOT NULL
        REFERENCES public.accounts(id) ON DELETE RESTRICT,

    user_id UUID NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,

    service_code VARCHAR(50) NOT NULL
        REFERENCES public.financial_services(code) ON DELETE RESTRICT,

    currency CHAR(3) NOT NULL
        REFERENCES public.currencies(code) ON DELETE RESTRICT,

    amount NUMERIC NOT NULL,

    completed_at TIMESTAMPTZ NOT NULL,

    attributed_at TIMESTAMPTZ NOT NULL,

    attribution_basis TEXT NOT NULL DEFAULT
        'CURRENT_ACCOUNT_OWNERSHIP',

    CHECK (
        amount > 0
        AND amount < 10000000000000000
        AND amount <> 'NaN'::NUMERIC
    ),

    CHECK (
        isfinite(completed_at)
        AND isfinite(attributed_at)
        AND completed_at <= attributed_at
    ),

    CHECK (
        attribution_basis = 'CURRENT_ACCOUNT_OWNERSHIP'
    )
);

CREATE INDEX idx_historical_limit_customer_scope
ON public.historical_transaction_limit_attributions (
    user_id,
    service_code,
    currency,
    completed_at
);

CREATE TRIGGER protect_historical_limit_attributions
BEFORE UPDATE OR DELETE
ON public.historical_transaction_limit_attributions
FOR EACH ROW
EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE TRIGGER protect_historical_limit_truncate
BEFORE TRUNCATE
ON public.historical_transaction_limit_attributions
FOR EACH STATEMENT
EXECUTE FUNCTION public.prevent_financial_truncate();

REVOKE ALL
ON public.historical_transaction_limit_attributions
FROM PUBLIC, fintrans_app;

INSERT INTO public.historical_transaction_limit_attributions (
    transaction_id,
    account_id,
    user_id,
    service_code,
    currency,
    amount,
    completed_at,
    attributed_at
)
SELECT
    t.id,
    a.id,
    a.user_id,
    CASE t.transaction_type
        WHEN 'deposit' THEN 'DEPOSIT'
        WHEN 'withdrawal' THEN 'WITHDRAWAL'
        WHEN 'transfer' THEN 'DOMESTIC_TRANSFER'
    END,
    t.currency,
    t.amount,
    t.completed_at,
    c.cutover_at
FROM public.transactions t
LEFT JOIN public.accounts a
    ON a.id = CASE
        WHEN t.transaction_type = 'deposit'
            THEN t.destination_account_id
        ELSE t.source_account_id
    END
CROSS JOIN historical_cutover c
WHERE t.status = 'completed'
  AND t.reversal_of_transaction_id IS NULL;

-- Initialise current UTC daily and monthly usage independently.
INSERT INTO public.customer_transaction_limit_usage (
    user_id,
    service_code,
    currency,
    period_type,
    period_start,
    consumed_amount,
    transaction_count
)
SELECT
    h.user_id,
    h.service_code,
    h.currency,
    'daily',
    (h.completed_at AT TIME ZONE 'UTC')::DATE,
    SUM(h.amount),
    COUNT(*)
FROM public.historical_transaction_limit_attributions h
CROSS JOIN historical_cutover c
WHERE (h.completed_at AT TIME ZONE 'UTC')::DATE =
      (c.cutover_at AT TIME ZONE 'UTC')::DATE
GROUP BY 1, 2, 3, 4, 5

UNION ALL

SELECT
    h.user_id,
    h.service_code,
    h.currency,
    'monthly',
    date_trunc(
        'month', h.completed_at AT TIME ZONE 'UTC'
    )::DATE,
    SUM(h.amount),
    COUNT(*)
FROM public.historical_transaction_limit_attributions h
CROSS JOIN historical_cutover c
WHERE date_trunc(
    'month', h.completed_at AT TIME ZONE 'UTC'
) = date_trunc(
    'month', c.cutover_at AT TIME ZONE 'UTC'
)
GROUP BY 1, 2, 3, 4, 5;

COMMENT ON TABLE
public.historical_transaction_limit_attributions IS
'Immutable historical usage attribution based on current account
ownership. Does not establish historical ownership independently
or represent retrospective regulatory approval.';

DO $verify$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM public.historical_transaction_limit_attributions
    ) <> (
        SELECT COUNT(*)
        FROM public.transactions
        WHERE status = 'completed'
          AND reversal_of_transaction_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Historical attribution count mismatch';
    END IF;

    RAISE NOTICE 'PASS: 01. All original transactions attributed';

    IF EXISTS (
        SELECT 1
        FROM public.historical_transaction_limit_attributions h
        JOIN public.transactions t
            ON t.id = h.transaction_id
        WHERE t.reversal_of_transaction_id IS NOT NULL
           OR t.status <> 'completed'
           OR h.amount <> t.amount
           OR h.currency <> t.currency
           OR h.completed_at <> t.completed_at
    ) THEN
        RAISE EXCEPTION 'Historical attribution mismatch';
    END IF;

    RAISE NOTICE 'PASS: 02. Historical transaction integrity';

    IF EXISTS (
        SELECT 1
        FROM public.historical_transaction_limit_attributions h
        JOIN public.accounts a ON a.id = h.account_id
        WHERE h.user_id <> a.user_id
           OR h.currency <> a.currency
    ) THEN
        RAISE EXCEPTION 'Historical account attribution mismatch';
    END IF;

    RAISE NOTICE 'PASS: 03. Current ownership attribution verified';

    IF COALESCE((
        SELECT SUM(transaction_count)
        FROM public.customer_transaction_limit_usage
        WHERE period_type = 'daily'
    ), 0) <> (
        SELECT COUNT(*)
        FROM public.historical_transaction_limit_attributions h
        CROSS JOIN historical_cutover c
        WHERE (h.completed_at AT TIME ZONE 'UTC')::DATE =
              (c.cutover_at AT TIME ZONE 'UTC')::DATE
    ) THEN
        RAISE EXCEPTION 'Daily usage count mismatch';
    END IF;

    RAISE NOTICE 'PASS: 04. Daily transaction count reconciled';

    IF COALESCE((
        SELECT SUM(transaction_count)
        FROM public.customer_transaction_limit_usage
        WHERE period_type = 'monthly'
    ), 0) <> (
        SELECT COUNT(*)
        FROM public.historical_transaction_limit_attributions h
        CROSS JOIN historical_cutover c
        WHERE date_trunc(
            'month', h.completed_at AT TIME ZONE 'UTC'
        ) = date_trunc(
            'month', c.cutover_at AT TIME ZONE 'UTC'
        )
    ) THEN
        RAISE EXCEPTION 'Monthly usage count mismatch';
    END IF;

    RAISE NOTICE 'PASS: 05. Monthly transaction count reconciled';

    IF EXISTS (
        SELECT 1
        FROM public.transaction_limit_consumptions
    ) OR EXISTS (
        SELECT 1
        FROM public.transaction_limit_policies
    ) THEN
        RAISE EXCEPTION 'Retrospective policy records created';
    END IF;

    RAISE NOTICE 'PASS: 06. No retrospective regulatory approvals';

    IF has_table_privilege(
        'fintrans_app',
        'public.historical_transaction_limit_attributions',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) OR has_any_column_privilege(
        'fintrans_app',
        'public.historical_transaction_limit_attributions',
        'SELECT,INSERT,UPDATE,REFERENCES'
    ) THEN
        RAISE EXCEPTION 'Unexpected application privileges';
    END IF;

    RAISE NOTICE 'PASS: 07. Historical attribution secured';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 08. All 24 currencies preserved';
    -- Independently reconstruct expected usage from transactions.
    IF EXISTS (
        WITH original_transactions AS (
            SELECT
                a.user_id,
                CASE t.transaction_type
                    WHEN 'deposit' THEN 'DEPOSIT'
                    WHEN 'withdrawal' THEN 'WITHDRAWAL'
                    WHEN 'transfer' THEN 'DOMESTIC_TRANSFER'
                END AS service_code,
                t.currency,
                t.amount,
                t.completed_at
            FROM public.transactions t
            JOIN public.accounts a
                ON a.id = CASE
                    WHEN t.transaction_type = 'deposit'
                        THEN t.destination_account_id
                    ELSE t.source_account_id
                END
            WHERE t.status = 'completed'
              AND t.reversal_of_transaction_id IS NULL
        ),
        expected AS (
            SELECT
                t.user_id,
                t.service_code,
                t.currency,
                p.period_type,
                p.period_start,
                SUM(t.amount) AS consumed_amount,
                COUNT(*) AS transaction_count
            FROM original_transactions t
            CROSS JOIN historical_cutover c
            CROSS JOIN LATERAL (
                VALUES
                    (
                        'daily',
                        (t.completed_at AT TIME ZONE 'UTC')::DATE,
                        (c.cutover_at AT TIME ZONE 'UTC')::DATE
                    ),
                    (
                        'monthly',
                        date_trunc(
                            'month',
                            t.completed_at AT TIME ZONE 'UTC'
                        )::DATE,
                        date_trunc(
                            'month',
                            c.cutover_at AT TIME ZONE 'UTC'
                        )::DATE
                    )
            ) AS p(period_type, period_start, current_period)
            WHERE p.period_start = p.current_period
            GROUP BY 1, 2, 3, 4, 5
        )
        SELECT 1
        FROM expected e
        FULL OUTER JOIN public.customer_transaction_limit_usage u
            ON u.user_id = e.user_id
           AND u.service_code = e.service_code
           AND u.currency = e.currency
           AND u.period_type = e.period_type
           AND u.period_start = e.period_start
        WHERE e.user_id IS NULL
           OR u.user_id IS NULL
           OR e.consumed_amount IS DISTINCT FROM u.consumed_amount
           OR e.transaction_count IS DISTINCT FROM u.transaction_count
    ) THEN
        RAISE EXCEPTION 'Independent monetary reconciliation failed';
    END IF;

    RAISE NOTICE 'PASS: 09. Independent monetary reconciliation';

    IF EXISTS (
        SELECT 1
        FROM public.historical_transaction_limit_attributions h
        JOIN public.transactions t ON t.id = h.transaction_id
        WHERE h.account_id IS DISTINCT FROM CASE
            WHEN t.transaction_type = 'deposit'
                THEN t.destination_account_id
            ELSE t.source_account_id
        END
        OR h.service_code IS DISTINCT FROM CASE t.transaction_type
            WHEN 'deposit' THEN 'DEPOSIT'
            WHEN 'withdrawal' THEN 'WITHDRAWAL'
            WHEN 'transfer' THEN 'DOMESTIC_TRANSFER'
        END
    ) THEN
        RAISE EXCEPTION 'Historical service or account mismatch';
    END IF;

    RAISE NOTICE 'PASS: 10. Service and account attribution verified';

    RAISE NOTICE 'SUCCESS: HISTORICAL USAGE RECONCILED';
END;
$verify$;

COMMIT;
