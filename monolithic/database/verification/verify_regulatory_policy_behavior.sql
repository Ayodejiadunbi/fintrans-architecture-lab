-- FinTrans Global: Regulatory policy behavioural verification.
-- Synthetic policy fixtures must never be committed.

\set ON_ERROR_STOP on
\pset pager off

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unsafe verification database.';
    END IF;

    IF current_user = 'fintrans_app'
        OR current_user <> (
            SELECT pg_get_userbyid(relowner)
            FROM pg_class
            WHERE oid = 'public.ledger_accounts'::regclass
        ) THEN
        RAISE EXCEPTION 'Database owner required.';
    END IF;
END;
$$;

-- Prevent concurrent modifications to regulatory fixtures.
LOCK TABLE
    public.countries,
    public.regulatory_profiles,
    public.financial_services,
    public.service_eligibility
IN SHARE ROW EXCLUSIVE MODE;

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.countries) <> 249
        OR EXISTS (
            SELECT 1 FROM public.countries
            WHERE NOT is_active
        )
        OR (SELECT COUNT(*) FROM public.regulatory_profiles
            WHERE status = 'restricted'
            AND is_simulated) <> 249
        OR (SELECT COUNT(*) FROM public.financial_services) <> 14
        OR EXISTS (
            SELECT 1 FROM public.financial_services
            WHERE is_active
        )
        OR EXISTS (
            SELECT 1 FROM public.service_eligibility
        ) THEN
        RAISE EXCEPTION 'Unexpected regulatory baseline.';
    END IF;
END;
$$;

CREATE FUNCTION pg_temp.assert_eligibility(
    p_test TEXT,
    p_country TEXT,
    p_service TEXT,
    p_expected BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_actual BOOLEAN;
BEGIN
    v_actual := public.is_country_service_eligible(
        p_country, p_service
    );

    IF v_actual IS DISTINCT FROM p_expected THEN
        RAISE EXCEPTION
            'FAIL: %, expected %, received %',
            p_test, p_expected, v_actual;
    END IF;

    RAISE NOTICE 'PASS: %', p_test;
END;
$$;

SELECT pg_temp.assert_eligibility('1. Default-deny baseline', 'GB', 'DEPOSIT', FALSE);

UPDATE public.regulatory_profiles
SET status = 'permitted',
    effective_from = now() - interval '1 day',
    effective_until = NULL
WHERE country_code = 'GB';

SELECT pg_temp.assert_eligibility('2. Permitted jurisdiction alone is insufficient', 'GB', 'DEPOSIT', FALSE);

UPDATE public.financial_services
SET is_active = TRUE
WHERE code = 'DEPOSIT';

SELECT pg_temp.assert_eligibility('3. Active service without permission denied', 'GB', 'DEPOSIT', FALSE);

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
    'TEMPORARY-ACADEMIC-TEST',
    now() - interval '1 day'
);

SELECT pg_temp.assert_eligibility('4. Explicit valid permission accepted', 'GB', 'DEPOSIT', TRUE);

SELECT pg_temp.assert_eligibility('5. Unapproved jurisdiction denied', 'NG', 'DEPOSIT', FALSE);

SELECT pg_temp.assert_eligibility('6. Unapproved service denied', 'GB', 'WITHDRAWAL', FALSE);

UPDATE public.regulatory_profiles
    SET status = 'suspended'
    WHERE country_code = 'GB';

SELECT pg_temp.assert_eligibility('7. Suspended jurisdiction denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.regulatory_profiles
    SET status = 'prohibited'
    WHERE country_code = 'GB';

SELECT pg_temp.assert_eligibility('8. Prohibited jurisdiction denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.regulatory_profiles
SET status = 'permitted',
    effective_from = now() - interval '2 days',
    effective_until = now() - interval '1 day'
WHERE country_code = 'GB';

SELECT pg_temp.assert_eligibility('9. Expired regulatory profile denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.regulatory_profiles
SET effective_from = now() + interval '1 day',
    effective_until = NULL
WHERE country_code = 'GB';

SELECT pg_temp.assert_eligibility('10. Future regulatory profile denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.regulatory_profiles
SET effective_from = now() - interval '1 day'
WHERE country_code = 'GB';

UPDATE public.service_eligibility
SET effective_from = now() - interval '2 days',
    effective_until = now() - interval '1 day'
WHERE country_code = 'GB'
AND service_code = 'DEPOSIT';

SELECT pg_temp.assert_eligibility('11. Expired service permission denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.service_eligibility
SET effective_from = now() + interval '1 day',
    effective_until = NULL
WHERE country_code = 'GB'
AND service_code = 'DEPOSIT';

SELECT pg_temp.assert_eligibility('12. Future service permission denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.service_eligibility
SET effective_from = now() - interval '1 day',
    is_allowed = FALSE
WHERE country_code = 'GB'
AND service_code = 'DEPOSIT';

SELECT pg_temp.assert_eligibility('13. Explicit service denial enforced', 'GB', 'DEPOSIT', FALSE);

UPDATE public.service_eligibility
SET is_allowed = TRUE
WHERE country_code = 'GB'
AND service_code = 'DEPOSIT';

UPDATE public.financial_services
SET is_active = FALSE
WHERE code = 'DEPOSIT';

SELECT pg_temp.assert_eligibility('14. Inactive financial service denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.financial_services
SET is_active = TRUE
WHERE code = 'DEPOSIT';

UPDATE public.countries
SET is_active = FALSE
WHERE code = 'GB';

SELECT pg_temp.assert_eligibility('15. Inactive jurisdiction denied', 'GB', 'DEPOSIT', FALSE);

UPDATE public.countries
SET is_active = TRUE
WHERE code = 'GB';

SELECT pg_temp.assert_eligibility('16. Restored valid policy accepted', 'GB', 'DEPOSIT', TRUE);

SELECT pg_temp.assert_eligibility('17. Lowercase country denied', 'gb', 'DEPOSIT', FALSE);

SELECT pg_temp.assert_eligibility('18. Country whitespace denied', 'GB ', 'DEPOSIT', FALSE);

SELECT pg_temp.assert_eligibility('19. Lowercase service denied', 'GB', 'deposit', FALSE);

SELECT pg_temp.assert_eligibility('20. Service whitespace denied', 'GB', 'DEPOSIT ', FALSE);

SELECT pg_temp.assert_eligibility('21. Unknown country denied', 'ZZ', 'DEPOSIT', FALSE);

SELECT pg_temp.assert_eligibility('22. Unknown service denied', 'GB', 'UNKNOWN_SERVICE', FALSE);

SELECT pg_temp.assert_eligibility('23. Empty country denied', '', 'DEPOSIT', FALSE);

SELECT pg_temp.assert_eligibility('24. Empty service denied', 'GB', '', FALSE);

SELECT pg_temp.assert_eligibility('25. Null country denied', NULL, 'DEPOSIT', FALSE);

SELECT pg_temp.assert_eligibility('26. Null service denied', 'GB', NULL, FALSE);

SELECT pg_temp.assert_eligibility('27. Both null inputs denied', NULL, NULL, FALSE);

SELECT pg_temp.assert_eligibility('28. Valid policy remains operational', 'GB', 'DEPOSIT', TRUE);

ROLLBACK;

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.regulatory_profiles
        WHERE status = 'restricted'
        AND is_simulated) <> 249
        OR EXISTS (
            SELECT 1 FROM public.financial_services
            WHERE is_active
        )
        OR EXISTS (
            SELECT 1 FROM public.service_eligibility
        )
        OR EXISTS (
            SELECT 1 FROM public.countries
            WHERE NOT is_active
        )
        OR (SELECT COUNT(*) FROM public.currencies
            WHERE is_active) <> 24
        OR (
            SELECT COUNT(*)
            FROM public.countries
            CROSS JOIN public.financial_services
        ) <> 3486
        OR EXISTS (
            SELECT 1
            FROM public.countries c
            CROSS JOIN public.financial_services fs
            WHERE public.is_country_service_eligible(
                c.code, fs.code
            ) IS DISTINCT FROM FALSE
        ) THEN
        RAISE EXCEPTION 'Regulatory rollback verification failed.';
    END IF;

    RAISE NOTICE 'PASS: Original default-deny baseline restored.';
END;
$$;

COMMIT;

\echo SUCCESS: ALL 29 REGULATORY BEHAVIOURAL CHECKS PASSED.
