-- FinTrans Global: Regulatory application-role security.
-- All synthetic regulatory changes must be rolled back.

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

LOCK TABLE
    public.countries,
    public.regulatory_profiles,
    public.financial_services,
    public.service_eligibility
IN SHARE ROW EXCLUSIVE MODE;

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
        OR NOT EXISTS (
            SELECT 1 FROM public.regulatory_profiles
            WHERE country_code = 'GB'
        )
        OR NOT EXISTS (
            SELECT 1 FROM public.financial_services
            WHERE code = 'DEPOSIT'
        ) THEN
        RAISE EXCEPTION 'Unexpected regulatory baseline.';
    END IF;
END;
$$;

SET LOCAL ROLE fintrans_app;

DO $$
BEGIN
    IF current_user <> 'fintrans_app' THEN
        RAISE EXCEPTION 'Application role not active.';
    END IF;

    RAISE NOTICE 'PASS 1/9: Application role confirmed.';

    IF public.is_country_service_eligible(
        'GB', 'DEPOSIT'
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Default-deny policy failed.';
    END IF;

    RAISE NOTICE 'PASS 2/9: Application default-deny enforced.';

    BEGIN
        UPDATE public.regulatory_profiles
        SET status = 'permitted'
        WHERE country_code = 'GB';

        RAISE EXCEPTION 'Unauthorized profile update succeeded.';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS 3/9: Profile update denied.';
    END;

    BEGIN
        UPDATE public.financial_services
        SET is_active = TRUE
        WHERE code = 'DEPOSIT';

        RAISE EXCEPTION 'Unauthorized service activation succeeded.';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS 4/9: Service activation denied.';
    END;

    BEGIN
        INSERT INTO public.service_eligibility (
            country_code,
            service_code,
            is_allowed,
            policy_reference
        )
        VALUES (
            'GB',
            'DEPOSIT',
            TRUE,
            'UNAUTHORISED-TEST'
        );

        RAISE EXCEPTION 'Unauthorized permission insertion succeeded.';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS 5/9: Permission insertion denied.';
    END;

    BEGIN
        DELETE FROM public.regulatory_profiles
        WHERE country_code = 'GB';

        RAISE EXCEPTION 'Unauthorized profile deletion succeeded.';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS 6/9: Profile deletion denied.';
    END;
END;
$$;

RESET ROLE;

-- Configure an authorised synthetic policy as database owner.

UPDATE public.regulatory_profiles
SET status = 'permitted',
    effective_from = now() - interval '1 day',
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
    'TEMPORARY-APPLICATION-ROLE-TEST',
    now() - interval '1 day'
);

SET LOCAL ROLE fintrans_app;

DO $$
BEGIN
    IF current_user <> 'fintrans_app' THEN
        RAISE EXCEPTION 'Application role not active.';
    END IF;

    IF public.is_country_service_eligible(
        'GB', 'DEPOSIT'
    ) IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Valid permission evaluation failed.';
    END IF;

    RAISE NOTICE 'PASS 7/9: Valid permission evaluated.';

    IF public.is_country_service_eligible(
        'NG', 'DEPOSIT'
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Unapproved jurisdiction accepted.';
    END IF;

    RAISE NOTICE 'PASS 8/9: Unapproved jurisdiction denied.';
END;
$$;

RESET ROLE;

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
        RAISE EXCEPTION 'Regulatory baseline restoration failed.';
    END IF;

    RAISE NOTICE 'PASS 9/9: Default-deny baseline restored.';
END;
$$;

COMMIT;

\echo SUCCESS: ALL 9 REGULATORY ROLE SECURITY CHECKS PASSED.
