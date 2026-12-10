\set ON_ERROR_STOP on
\pset pager off

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SET LOCAL search_path = pg_catalog, public, pg_temp;

DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unauthorised verification database.';
    END IF;

    -- Assertion 1: Complete regulatory coverage

    IF (SELECT COUNT(*) FROM public.regulatory_profiles) <> 249
       OR EXISTS (
           SELECT 1
           FROM public.countries c
           LEFT JOIN public.regulatory_profiles rp
               ON rp.country_code = c.code
           WHERE rp.country_code IS NULL
       ) THEN
        RAISE EXCEPTION 'Regulatory coverage incomplete.';
    END IF;

    RAISE NOTICE 'PASS 1/12: Complete regulatory coverage.';

    -- Assertion 2: Restricted simulated jurisdictions

    IF EXISTS (
        SELECT 1
        FROM public.regulatory_profiles
        WHERE status <> 'restricted'
           OR is_simulated IS DISTINCT FROM TRUE
    ) THEN
        RAISE EXCEPTION 'Unexpected jurisdiction permission.';
    END IF;

    RAISE NOTICE 'PASS 2/12: Restricted simulated jurisdictions.';

    -- Assertion 3: Exact financial capability catalogue

    IF (
        SELECT array_agg(code::TEXT ORDER BY code)
        FROM public.financial_services
    ) IS DISTINCT FROM ARRAY[
        'ACCOUNT_OPENING',
        'BILL_PAYMENT',
        'CARD_ISSUANCE',
        'CARD_PAYMENT',
        'CURRENCY_EXCHANGE',
        'DEPOSIT',
        'DOMESTIC_TRANSFER',
        'INTERNATIONAL_TRANSFER',
        'MERCHANT_PAYMENT',
        'MERCHANT_SETTLEMENT',
        'MOBILE_MONEY',
        'PROTECTED_PAYMENT',
        'SAVINGS',
        'WITHDRAWAL'
    ]::TEXT[] THEN
        RAISE EXCEPTION 'Financial capability catalogue mismatch.';
    END IF;

    RAISE NOTICE 'PASS 3/12: Exact financial capability catalogue.';

    -- Assertion 4: Inactive financial capabilities

    IF EXISTS (
        SELECT 1 FROM public.financial_services
        WHERE is_active
    ) THEN
        RAISE EXCEPTION 'Unexpected active financial capability.';
    END IF;

    RAISE NOTICE 'PASS 4/12: All capabilities inactive.';

    -- Assertion 5: No service permissions

    IF EXISTS (
        SELECT 1 FROM public.service_eligibility
    ) THEN
        RAISE EXCEPTION 'Unexpected service permissions.';
    END IF;

    RAISE NOTICE 'PASS 5/12: No service permissions granted.';

    -- Assertion 6: Complete default-deny evaluation

    IF (SELECT COUNT(*) FROM public.countries) <> 249
       OR EXISTS (
           SELECT 1
           FROM public.countries c
           CROSS JOIN public.financial_services fs
           WHERE public.is_country_service_eligible(
               c.code, fs.code
           ) IS DISTINCT FROM FALSE
       ) THEN
        RAISE EXCEPTION 'Default-deny verification failed.';
    END IF;

    RAISE NOTICE 'PASS 6/12: All 3486 combinations denied.';

    -- Assertion 7: Unknown and malformed identifiers

    IF public.is_country_service_eligible(
        'ZZ', 'DEPOSIT'
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        'GB', 'UNKNOWN_SERVICE'
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        '', 'DEPOSIT'
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        'GB', ''
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Invalid identifier evaluation failed.';
    END IF;

    RAISE NOTICE 'PASS 7/12: Invalid identifiers denied.';

    -- Assertion 8: Missing regulatory inputs

    IF public.is_country_service_eligible(
        NULL, 'DEPOSIT'
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        'GB', NULL
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        NULL, NULL
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Missing input evaluation failed.';
    END IF;

    RAISE NOTICE 'PASS 8/12: Missing inputs denied.';

    -- Assertion 9: Application read permissions

    IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.regulatory_profiles',
            'public.financial_services',
            'public.service_eligibility'
        ]) AS t(table_name)
        WHERE NOT has_table_privilege(
            'fintrans_app', t.table_name, 'SELECT'
        )
    ) THEN
        RAISE EXCEPTION 'Application read permission missing.';
    END IF;

    RAISE NOTICE 'PASS 9/12: Application read access verified.';

    -- Assertion 10: No application write privileges

    IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.regulatory_profiles',
            'public.financial_services',
            'public.service_eligibility'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
            'REFERENCES', 'TRIGGER', 'MAINTAIN'
        ]) AS p(privilege)
        WHERE has_table_privilege(
            'fintrans_app', t.table_name, p.privilege
        )
    ) OR EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.regulatory_profiles',
            'public.financial_services',
            'public.service_eligibility'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'INSERT', 'UPDATE', 'REFERENCES'
        ]) AS p(privilege)
        WHERE has_any_column_privilege(
            'fintrans_app', t.table_name, p.privilege
        )
    ) THEN
        RAISE EXCEPTION 'Unauthorised application privileges.';
    END IF;

    RAISE NOTICE 'PASS 10/12: Application write access denied.';

    -- Assertion 11: Secure function configuration

    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc p
        WHERE p.oid =
            'public.is_country_service_eligible(text,text)'::regprocedure
          AND NOT p.prosecdef
          AND p.provolatile = 's'
          AND p.proconfig @> ARRAY[
              'search_path=pg_catalog, public, pg_temp'
          ]
    ) THEN
        RAISE EXCEPTION 'Insecure policy function configuration.';
    END IF;

    RAISE NOTICE 'PASS 11/12: Secure function configuration.';

    -- Assertion 12: Function execution permissions

    IF NOT has_function_privilege(
        'fintrans_app',
        'public.is_country_service_eligible(text,text)',
        'EXECUTE'
    ) OR EXISTS (
        SELECT 1
        FROM pg_proc p
        CROSS JOIN LATERAL aclexplode(
            COALESCE(p.proacl, acldefault('f', p.proowner))
        ) AS a
        WHERE p.oid =
            'public.is_country_service_eligible(text,text)'::regprocedure
          AND a.grantee = 0
          AND a.privilege_type = 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Invalid function execution permissions.';
    END IF;

    RAISE NOTICE 'PASS 12/12: Function permissions verified.';

END;
$$;

COMMIT;

\echo 'SUCCESS: ALL 12 REGULATORY ASSERTIONS PASSED.'
