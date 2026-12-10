\set ON_ERROR_STOP on
\pset pager off

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- Verify the authorised database and execution role.
DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unauthorised test database.';
    END IF;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid = 'public.users'::regclass
       ) THEN
        RAISE EXCEPTION 'Unauthorised execution role.';
    END IF;
END;
$$;

LOCK TABLE
    public.users,
    public.customer_regulatory_profiles,
    public.customer_verification_history
IN SHARE ROW EXCLUSIVE MODE;

-- Reusable assertion for prohibited SQL operations.
CREATE FUNCTION pg_temp.assert_permission_denied(
    p_test TEXT,
    p_sql TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
AS $function$
BEGIN
    IF CURRENT_USER <> 'fintrans_app' THEN
        RAISE EXCEPTION 'Incorrect test execution role.';
    END IF;

    BEGIN
        EXECUTE p_sql;

        RAISE EXCEPTION
            'FAIL: %. Unauthorised operation succeeded.',
            p_test;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS: %', p_test;
    END;
END;
$function$;

-- Execute application operations under the restricted role.
SET LOCAL ROLE fintrans_app;

-- 01. Legitimate registration remains available.
INSERT INTO public.users (
    full_name, email, password_hash
)
VALUES (
    'Synthetic Security Customer',
    'fintrans-security-013@example.invalid',
    'SYNTHETIC-NON-LOGIN-FIXTURE'
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.users
        WHERE email = 'fintrans-security-013@example.invalid'
          AND role = 'customer'
          AND is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'FAIL: Registration defaults incorrect.';
    END IF;

    RAISE NOTICE 'PASS: 01. Legitimate registration preserved.';
END;
$$;

SELECT pg_temp.assert_permission_denied(
    '02. Direct administrator registration denied',
    $sql$
        INSERT INTO public.users (
            full_name, email, password_hash, role
        )
        VALUES (
            'Synthetic Security Administrator',
            'fintrans-security-admin-013@example.invalid',
            'SYNTHETIC-NON-LOGIN-FIXTURE',
            'admin'
        )
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '03. Explicit user identifier insertion denied',
    $sql$
        INSERT INTO public.users (
            id, full_name, email, password_hash
        )
        VALUES (
            gen_random_uuid(),
            'Synthetic Security Customer',
            'fintrans-security-id-013@example.invalid',
            'SYNTHETIC-NON-LOGIN-FIXTURE'
        )
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '04. Explicit account activation insertion denied',
    $sql$
        INSERT INTO public.users (
            full_name, email, password_hash, is_active
        )
        VALUES (
            'Synthetic Security Customer',
            'fintrans-security-active-013@example.invalid',
            'SYNTHETIC-NON-LOGIN-FIXTURE',
            TRUE
        )
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '05. Direct role escalation denied',
    $sql$
        UPDATE public.users
        SET role = 'admin'
        WHERE email = 'fintrans-security-013@example.invalid'
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '06. Direct activation changes denied',
    $sql$
        UPDATE public.users
        SET is_active = FALSE
        WHERE email = 'fintrans-security-013@example.invalid'
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '07. Direct password modification denied',
    $sql$
        UPDATE public.users
        SET password_hash = 'UNAUTHORISED-CHANGE'
        WHERE email = 'fintrans-security-013@example.invalid'
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '08. Direct identity modification denied',
    $sql$
        UPDATE public.users
        SET email = 'unauthorised@example.invalid'
        WHERE email = 'fintrans-security-013@example.invalid'
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '09. Direct user deletion denied',
    $sql$
        DELETE FROM public.users
        WHERE email = 'fintrans-security-013@example.invalid'
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '10. Direct regulatory profile access denied',
    $sql$
        SELECT * FROM public.customer_regulatory_profiles
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '11. Direct KYC modification denied',
    $sql$
        UPDATE public.customer_regulatory_profiles
        SET kyc_status = 'verified'
        WHERE user_id = (
            SELECT id FROM public.users
            WHERE email = 'fintrans-security-013@example.invalid'
        )
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '12. Direct AML modification denied',
    $sql$
        UPDATE public.customer_regulatory_profiles
        SET aml_status = 'cleared'
        WHERE user_id = (
            SELECT id FROM public.users
            WHERE email = 'fintrans-security-013@example.invalid'
        )
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '13. Direct risk modification denied',
    $sql$
        UPDATE public.customer_regulatory_profiles
        SET risk_level = 'low'
        WHERE user_id = (
            SELECT id FROM public.users
            WHERE email = 'fintrans-security-013@example.invalid'
        )
    $sql$
);

SELECT pg_temp.assert_permission_denied(
    '14. Verification history insertion denied',
    $sql$
        INSERT INTO public.customer_verification_history (
            user_id,
            verification_type,
            new_status,
            decision_reference
        )
        SELECT
            id,
            'KYC',
            'verified',
            'UNAUTHORISED-DECISION'
        FROM public.users
        WHERE email = 'fintrans-security-013@example.invalid'
    $sql$
);

-- A customer must never pass administrator verification.
DO $$
DECLARE
    v_user UUID;
BEGIN
    SELECT id INTO STRICT v_user
    FROM public.users
    WHERE email = 'fintrans-security-013@example.invalid';

    IF EXISTS (
        SELECT 1
        FROM public.lock_active_administrator(v_user)
    ) THEN
        RAISE EXCEPTION
            'FAIL: Customer accepted as administrator.';
    END IF;

    RAISE NOTICE
        'PASS: 15. Customer administrator verification denied.';
END;
$$;

RESET ROLE;

-- Verify that rejected operations did not alter the fixture.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.users u
        JOIN public.customer_regulatory_profiles crp
          ON crp.user_id = u.id
        WHERE u.email = 'fintrans-security-013@example.invalid'
          AND u.role = 'customer'
          AND u.is_active = TRUE
          AND u.password_hash = 'SYNTHETIC-NON-LOGIN-FIXTURE'
          AND crp.kyc_status = 'pending'
          AND crp.aml_status = 'pending'
          AND crp.risk_level = 'unassessed'
          AND crp.is_simulated = TRUE
    ) THEN
        RAISE EXCEPTION
            'FAIL: Customer security baseline compromised.';
    END IF;

    RAISE NOTICE
        'PASS: 16. Customer security baseline preserved.';
END;
$$;

ROLLBACK;

-- Verify removal of synthetic test data.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.users
        WHERE email LIKE 'fintrans-security-%-013@example.invalid'
           OR email = 'fintrans-security-013@example.invalid'
    ) THEN
        RAISE EXCEPTION 'FAIL: Synthetic test data remains.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'FAIL: Currency baseline changed.';
    END IF;

    RAISE NOTICE
        'PASS: 17. Test data rolled back and currencies preserved.';
END;
$$;

COMMIT;

\echo 'SUCCESS: ALL 17 USER PRIVILEGE SECURITY CHECKS PASSED.'
