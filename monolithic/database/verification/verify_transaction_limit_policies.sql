\set ON_ERROR_STOP on
\pset pager off

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- ============================================================
-- FINTRANS GLOBAL
-- Transaction limit policy behavioural verification
-- All synthetic policies are rolled back.
-- ============================================================

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unauthorised test database';
    END IF;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid =
               'public.transaction_limit_policies'::regclass
       )
    THEN
        RAISE EXCEPTION 'Database owner required';
    END IF;
END;
$guard$;

LOCK TABLE public.transaction_limit_policies
IN SHARE ROW EXCLUSIVE MODE;

DO $baseline$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.transaction_limit_policies
    ) THEN
        RAISE EXCEPTION
            'Expected empty policy baseline';
    END IF;

    RAISE NOTICE 'PASS: 01. Empty policy baseline verified';
END;
$baseline$;

-- Execute a prohibited operation and verify its SQLSTATE.

CREATE FUNCTION pg_temp.assert_rejected(
    p_test TEXT,
    p_sql TEXT,
    p_expected_state TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $function$
BEGIN
    BEGIN
        EXECUTE p_sql;

    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> p_expected_state THEN
            RAISE EXCEPTION
                '%: expected SQLSTATE %, received %: %',
                p_test,
                p_expected_state,
                SQLSTATE,
                SQLERRM;
        END IF;

        RAISE NOTICE 'PASS: %', p_test;
        RETURN;
    END;

    RAISE EXCEPTION
        '%: prohibited operation succeeded',
        p_test;
END;
$function$;

-- ============================================================
-- 1. Valid synthetic policy
-- ============================================================

INSERT INTO public.transaction_limit_policies (
    country_code,
    service_code,
    currency,
    risk_level,
    single_transaction_limit,
    daily_limit,
    monthly_limit,
    policy_reference
)
VALUES (
    'GB',
    'WITHDRAWAL',
    'GBP',
    'low',
    100.00,
    500.00,
    2000.00,
    'SYNTHETIC-LIMIT-014'
);

DO $valid$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.transaction_limit_policies
        WHERE policy_reference = 'SYNTHETIC-LIMIT-014'
          AND is_active = FALSE
          AND is_simulated = TRUE
          AND policy_version = 1
          AND single_transaction_limit = 100.00
          AND daily_limit = 500.00
          AND monthly_limit = 2000.00
    ) THEN
        RAISE EXCEPTION 'Valid policy verification failed';
    END IF;

    RAISE NOTICE 'PASS: 02. Valid simulated policy accepted';
END;
$valid$;

-- ============================================================
-- 2. Monetary and policy constraint verification
-- ============================================================

SELECT pg_temp.assert_rejected(
    '03. Zero single transaction limit rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET single_transaction_limit = 0
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '04. Negative daily limit rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET daily_limit = -1
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '05. Single limit above daily limit rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET single_transaction_limit = 600
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '06. Daily limit above monthly limit rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET daily_limit = 3000
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '07. Invalid policy version rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET policy_version = 0
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '08. Blank policy reference rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET policy_reference = '   '
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '09. Non-simulated policy rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET is_simulated = FALSE
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '10. High-risk policy rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET risk_level = 'high'
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '11. Invalid effective period rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET effective_until = effective_from
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '12. Unknown country rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET country_code = 'ZZ'
    $sql$,
    '23503'
);

SELECT pg_temp.assert_rejected(
    '13. Unknown financial service rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET service_code = 'UNKNOWN_SERVICE_014'
    $sql$,
    '23503'
);

-- ============================================================
-- 3. Policy versioning and active policy uniqueness
-- ============================================================

INSERT INTO public.transaction_limit_policies (
    country_code,
    service_code,
    currency,
    risk_level,
    single_transaction_limit,
    daily_limit,
    monthly_limit,
    policy_version,
    policy_reference
)
VALUES (
    'GB',
    'WITHDRAWAL',
    'GBP',
    'low',
    200,
    600,
    3000,
    2,
    'SYNTHETIC-LIMIT-014-V2'
);

DO $versions$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM public.transaction_limit_policies
    ) <> 2 THEN
        RAISE EXCEPTION 'Policy version verification failed';
    END IF;

    RAISE NOTICE 'PASS: 14. Multiple policy versions accepted';
END;
$versions$;

SELECT pg_temp.assert_rejected(
    '15. Duplicate policy version rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET policy_version = 1
        WHERE policy_version = 2
    $sql$,
    '23505'
);

UPDATE public.transaction_limit_policies
SET is_active = TRUE
WHERE policy_version = 1;

SELECT pg_temp.assert_rejected(
    '16. Multiple active policies rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET is_active = TRUE
        WHERE policy_version = 2
    $sql$,
    '23505'
);

UPDATE public.transaction_limit_policies
SET is_active = FALSE
WHERE policy_version = 1;

UPDATE public.transaction_limit_policies
SET is_active = TRUE
WHERE policy_version = 2;

DO $activation$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM public.transaction_limit_policies
        WHERE is_active = TRUE
          AND policy_version = 2
    ) <> 1 OR (
        SELECT COUNT(*)
        FROM public.transaction_limit_policies
        WHERE is_active = TRUE
    ) <> 1 THEN
        RAISE EXCEPTION 'Policy activation failed';
    END IF;

    RAISE NOTICE 'PASS: 17. Controlled version replacement accepted';
END;
$activation$;

-- ============================================================
-- 4. Currency precision verification
-- ============================================================

INSERT INTO public.transaction_limit_policies (
    country_code,
    service_code,
    currency,
    risk_level,
    single_transaction_limit,
    daily_limit,
    monthly_limit,
    policy_reference
)
VALUES (
    'JP',
    'WITHDRAWAL',
    'JPY',
    'low',
    1000,
    5000,
    20000,
    'SYNTHETIC-LIMIT-014-JPY'
);

DO $currency$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.transaction_limit_policies
        WHERE currency = 'JPY'
          AND single_transaction_limit = 1000
          AND daily_limit = 5000
          AND monthly_limit = 20000
    ) THEN
        RAISE EXCEPTION 'JPY policy verification failed';
    END IF;

    RAISE NOTICE 'PASS: 18. Valid zero-decimal currency policy accepted';
END;
$currency$;

SELECT pg_temp.assert_rejected(
    '19. Excess GBP single-limit precision rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET single_transaction_limit = 100.001
        WHERE currency = 'GBP'
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '20. Excess GBP daily-limit precision rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET daily_limit = 500.001
        WHERE currency = 'GBP'
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '21. Excess GBP monthly-limit precision rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET monthly_limit = 2000.001
        WHERE currency = 'GBP'
    $sql$,
    '23514'
);

SELECT pg_temp.assert_rejected(
    '22. Fractional JPY threshold rejected',
    $sql$
        UPDATE public.transaction_limit_policies
        SET single_transaction_limit = 1000.50
        WHERE currency = 'JPY'
    $sql$,
    '23514'
);

-- ============================================================
-- 5. Application privilege verification
-- ============================================================

SET LOCAL ROLE fintrans_app;

SELECT pg_temp.assert_rejected(
    '23. Application policy SELECT denied',
    'SELECT * FROM public.transaction_limit_policies',
    '42501'
);

SELECT pg_temp.assert_rejected(
    '24. Application policy INSERT denied',
    $sql$
        INSERT INTO public.transaction_limit_policies
        DEFAULT VALUES
    $sql$,
    '42501'
);

SELECT pg_temp.assert_rejected(
    '25. Application policy UPDATE denied',
    $sql$
        UPDATE public.transaction_limit_policies
        SET daily_limit = 999999
    $sql$,
    '42501'
);

SELECT pg_temp.assert_rejected(
    '26. Application policy DELETE denied',
    'DELETE FROM public.transaction_limit_policies',
    '42501'
);

SELECT pg_temp.assert_rejected(
    '27. Application policy TRUNCATE denied',
    'TRUNCATE public.transaction_limit_policies',
    '42501'
);

RESET ROLE;

DO $integrity$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM public.transaction_limit_policies
    ) <> 3 THEN
        RAISE EXCEPTION 'Unexpected policy record count';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.transaction_limit_policies
        WHERE is_active = TRUE
    ) <> 1 THEN
        RAISE EXCEPTION 'Unexpected active policy count';
    END IF;

    RAISE NOTICE 'PASS: 28. Policy integrity preserved';
END;
$integrity$;

ROLLBACK;

-- ============================================================
-- 6. Verify original database baseline after rollback
-- ============================================================

BEGIN TRANSACTION
ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $restore$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.transaction_limit_policies
    ) THEN
        RAISE EXCEPTION 'Synthetic policies remain after rollback';
    END IF;

    RAISE NOTICE 'PASS: 29. All synthetic policies rolled back';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active = TRUE
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency baseline changed';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.financial_services
        WHERE is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'Regulatory baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 30. Currency and regulatory baselines preserved';
END;
$restore$;

COMMIT;

\echo SUCCESS: ALL 30 TRANSACTION LIMIT POLICY CHECKS PASSED.
