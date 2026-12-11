\set ON_ERROR_STOP on
\pset pager off

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) OR CURRENT_USER <> 'ayodejiadunbi'
       OR inet_server_port() <> 5433
    THEN
        RAISE EXCEPTION 'Unauthorised test environment';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.transaction_limit_policies
    ) OR EXISTS (
        SELECT 1 FROM public.customer_transaction_limit_usage
    ) OR EXISTS (
        SELECT 1 FROM public.transaction_limit_consumptions
    ) OR EXISTS (
        SELECT 1 FROM public.financial_services WHERE is_active
    ) THEN
        RAISE EXCEPTION 'Unexpected test baseline';
    END IF;
END;
$guard$;

CREATE FUNCTION pg_temp.assert_rejected(
    test_name TEXT,
    statement TEXT,
    expected_state TEXT,
    expected_message TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
AS $function$
DECLARE
    actual_state TEXT;
    actual_message TEXT;
BEGIN
    BEGIN
        EXECUTE statement;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS
            actual_state = RETURNED_SQLSTATE,
            actual_message = MESSAGE_TEXT;
    END;

    IF actual_state IS DISTINCT FROM expected_state
       OR (
           expected_message IS NOT NULL
           AND actual_message IS DISTINCT FROM expected_message
       )
    THEN
        RAISE EXCEPTION
            'FAIL: %, expected % / %, received % / %',
            test_name,
            expected_state,
            expected_message,
            actual_state,
            actual_message;
    END IF;

    RAISE NOTICE 'PASS: %', test_name;
END;
$function$;

-- Select an existing active customer account.
CREATE TEMP TABLE limit_test_fixture
ON COMMIT DROP AS
SELECT
    a.id AS account_id,
    a.user_id
FROM public.accounts a
JOIN public.users u ON u.id = a.user_id
WHERE a.currency = 'GBP'
  AND a.is_active
  AND u.role = 'customer'
  AND u.is_active
ORDER BY a.id
LIMIT 1;

DO $test$
BEGIN
    IF (SELECT COUNT(*) FROM limit_test_fixture) <> 1 THEN
        RAISE EXCEPTION 'No eligible test account available';
    END IF;

    RAISE NOTICE 'PASS: 01. Test account selected';
END;
$test$;

-- Create rollback-only pending transactions.
CREATE TEMP TABLE limit_test_transactions (
    label TEXT PRIMARY KEY,
    transaction_id UUID NOT NULL UNIQUE,
    amount NUMERIC NOT NULL
) ON COMMIT DROP;

INSERT INTO limit_test_transactions
VALUES
    ('first', gen_random_uuid(), 60),
    ('second', gen_random_uuid(), 40),
    ('single_exceeded', gen_random_uuid(), 101),
    ('daily_exceeded', gen_random_uuid(), 1),
    ('monthly_exceeded', gen_random_uuid(), 30),
    ('boundary', gen_random_uuid(), 20);

INSERT INTO public.transactions (
    id,
    reference,
    destination_account_id,
    transaction_type,
    amount,
    currency,
    status,
    description,
    idempotency_key
)
SELECT
    t.transaction_id,
    'LIMIT-TEST-' || t.transaction_id::TEXT,
    f.account_id,
    'deposit',
    t.amount,
    'GBP',
    'pending',
    'SYNTHETIC-LIMIT-ENGINE-017',
    gen_random_uuid()
FROM limit_test_transactions t
CROSS JOIN limit_test_fixture f;

SELECT pg_temp.assert_rejected(
    '02. Unknown transaction rejected',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        gen_random_uuid()
    ),
    '22023',
    'Transaction not found'
);

SELECT pg_temp.assert_rejected(
    '03. Default-deny regulatory eligibility',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        transaction_id
    ),
    '42501',
    'Customer regulatory eligibility denied'
)
FROM limit_test_transactions
WHERE label = 'first';

-- Configure simulated eligibility inside this transaction.
UPDATE public.customer_regulatory_profiles
SET residence_country_code = 'GB',
    nationality_country_code = 'GB',
    kyc_status = 'verified',
    aml_status = 'cleared',
    risk_level = 'low',
    kyc_verified_at = CURRENT_TIMESTAMP - INTERVAL '1 day',
    kyc_expires_at = CURRENT_TIMESTAMP + INTERVAL '30 days',
    aml_screened_at = CURRENT_TIMESTAMP - INTERVAL '1 day'
WHERE user_id = (
    SELECT user_id FROM limit_test_fixture
);

UPDATE public.regulatory_profiles
SET status = 'permitted',
    effective_from = CURRENT_TIMESTAMP - INTERVAL '1 day',
    effective_until = NULL
WHERE country_code = 'GB';

UPDATE public.financial_services
SET is_active = TRUE
WHERE code = 'DEPOSIT';

INSERT INTO public.service_eligibility (
    country_code,
    service_code,
    is_allowed,
    policy_reference,
    effective_from
)
VALUES (
    'GB',
    'DEPOSIT',
    TRUE,
    'SYNTHETIC-LIMIT-ENGINE-017',
    CURRENT_TIMESTAMP - INTERVAL '1 day'
)
ON CONFLICT (country_code, service_code)
DO UPDATE SET
    is_allowed = TRUE,
    effective_from = EXCLUDED.effective_from,
    effective_until = NULL;

SELECT pg_temp.assert_rejected(
    '04. Missing limit policy rejected',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        transaction_id
    ),
    '42501',
    'No applicable transaction limit policy'
)
FROM limit_test_transactions
WHERE label = 'first';

INSERT INTO public.transaction_limit_policies (
    country_code,
    service_code,
    currency,
    risk_level,
    single_transaction_limit,
    daily_limit,
    monthly_limit,
    policy_reference,
    is_active,
    effective_from
)
VALUES (
    'GB',
    'DEPOSIT',
    'GBP',
    'low',
    100,
    100,
    120,
    'SYNTHETIC-LIMIT-ENGINE-017',
    TRUE,
    CURRENT_TIMESTAMP - INTERVAL '1 day'
);

SELECT pg_temp.assert_rejected(
    '05. Single transaction limit enforced',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        transaction_id
    ),
    '23514',
    'Single transaction limit exceeded'
)
FROM limit_test_transactions
WHERE label = 'single_exceeded';

SELECT public.consume_transaction_limit(transaction_id)
FROM limit_test_transactions
WHERE label = 'first';

DO $test$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM public.customer_transaction_limit_usage
        WHERE consumed_amount = 60
          AND transaction_count = 1
    ) <> 2 OR (
        SELECT COUNT(*)
        FROM public.transaction_limit_consumptions
        WHERE amount = 60
    ) <> 1 THEN
        RAISE EXCEPTION 'First consumption inconsistent';
    END IF;

    RAISE NOTICE 'PASS: 06. Atomic daily and monthly consumption';
END;
$test$;

SELECT pg_temp.assert_rejected(
    '07. Duplicate consumption rejected',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        transaction_id
    ),
    '23505',
    'Transaction allowance already consumed'
)
FROM limit_test_transactions
WHERE label = 'first';

SELECT public.consume_transaction_limit(transaction_id)
FROM limit_test_transactions
WHERE label = 'second';

DO $test$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM public.customer_transaction_limit_usage
        WHERE consumed_amount = 100
          AND transaction_count = 2
    ) <> 2 THEN
        RAISE EXCEPTION 'Exact daily boundary failed';
    END IF;

    RAISE NOTICE 'PASS: 08. Exact daily boundary accepted';
END;
$test$;

SELECT pg_temp.assert_rejected(
    '09. Daily limit enforced',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        transaction_id
    ),
    '23514',
    'daily transaction limit exceeded'
)
FROM limit_test_transactions
WHERE label = 'daily_exceeded';

-- Simulate earlier monthly usage while preserving monthly totals.
-- This is an owner-only test fixture adjustment.
UPDATE public.customer_transaction_limit_usage
SET consumed_amount = 0,
    transaction_count = 0
WHERE period_type = 'daily';

SELECT pg_temp.assert_rejected(
    '10. Monthly limit enforced',
    format(
        'SELECT public.consume_transaction_limit(%L::UUID)',
        transaction_id
    ),
    '23514',
    'monthly transaction limit exceeded'
)
FROM limit_test_transactions
WHERE label = 'monthly_exceeded';

DO $test$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.customer_transaction_limit_usage
        WHERE period_type = 'daily'
          AND consumed_amount = 0
          AND transaction_count = 0
    ) OR NOT EXISTS (
        SELECT 1
        FROM public.customer_transaction_limit_usage
        WHERE period_type = 'monthly'
          AND consumed_amount = 100
          AND transaction_count = 2
    ) OR (
        SELECT COUNT(*)
        FROM public.transaction_limit_consumptions
    ) <> 2 THEN
        RAISE EXCEPTION 'Partial consumption survived rejection';
    END IF;

    RAISE NOTICE 'PASS: 11. Monthly rejection rolls back daily usage';
END;
$test$;

SELECT public.consume_transaction_limit(transaction_id)
FROM limit_test_transactions
WHERE label = 'boundary';

DO $test$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.customer_transaction_limit_usage
        WHERE period_type = 'monthly'
          AND consumed_amount = 120
          AND transaction_count = 3
    ) OR (
        SELECT COUNT(*)
        FROM public.transaction_limit_consumptions
    ) <> 3 THEN
        RAISE EXCEPTION 'Exact monthly boundary failed';
    END IF;

    RAISE NOTICE 'PASS: 12. Exact monthly boundary accepted';
END;
$test$;

SET LOCAL ROLE fintrans_app;

SELECT pg_temp.assert_rejected(
    '13. Premature application execution denied',
    'SELECT public.consume_transaction_limit(gen_random_uuid())',
    '42501'
);

RESET ROLE;

ROLLBACK;

BEGIN READ ONLY;

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1 FROM public.transaction_limit_policies
    ) OR EXISTS (
        SELECT 1 FROM public.customer_transaction_limit_usage
    ) OR EXISTS (
        SELECT 1 FROM public.transaction_limit_consumptions
    ) OR EXISTS (
        SELECT 1 FROM public.financial_services WHERE is_active
    ) OR EXISTS (
        SELECT 1 FROM public.transactions
        WHERE description = 'SYNTHETIC-LIMIT-ENGINE-017'
    ) THEN
        RAISE EXCEPTION 'Test baseline not restored';
    END IF;

    RAISE NOTICE 'PASS: 14. Complete rollback baseline restored';
END;
$verify$;

COMMIT;

\echo SUCCESS: ALL 14 ATOMIC ENGINE BEHAVIOURAL CHECKS PASSED
