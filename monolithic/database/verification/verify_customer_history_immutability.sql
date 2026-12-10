\set ON_ERROR_STOP on
\pset pager off

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';

-- Restrict execution to authorised test databases.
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
       )
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid =
               'public.customer_verification_history'::regclass
       ) THEN
        RAISE EXCEPTION 'Unauthorised execution role.';
    END IF;

    RAISE NOTICE 'PASS: 01. Database and owner verified.';
END;
$$;

LOCK TABLE
    public.users,
    public.customer_regulatory_profiles,
    public.customer_verification_history
IN SHARE ROW EXCLUSIVE MODE;

-- Establish an isolated synthetic fixture.
DO $$
DECLARE
    v_user UUID;
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.users
        WHERE email = 'immutability-013@example.invalid'
    ) OR EXISTS (
        SELECT 1
        FROM public.customer_verification_history
        WHERE decision_reference =
            'SYNTHETIC-IMMUTABILITY-013'
    ) THEN
        RAISE EXCEPTION 'Existing synthetic fixture detected.';
    END IF;

    INSERT INTO public.users (
        full_name,
        email,
        password_hash
    )
    VALUES (
        'Synthetic Immutability Customer',
        'immutability-013@example.invalid',
        'SYNTHETIC-NON-LOGIN-FIXTURE'
    )
    RETURNING id INTO v_user;

    INSERT INTO public.customer_verification_history (
        user_id,
        verification_type,
        previous_status,
        new_status,
        decision_reference
    )
    VALUES (
        v_user,
        'KYC',
        NULL,
        'pending',
        'SYNTHETIC-IMMUTABILITY-013'
    );

    RAISE NOTICE 'PASS: 02. Synthetic history created.';
END;
$$;

-- Assert the exact expected SQLSTATE.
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
    EXCEPTION
        WHEN OTHERS THEN
            IF SQLSTATE <> p_expected_state THEN
                RAISE EXCEPTION
                    'FAIL: %. Expected %, received %.',
                    p_test,
                    p_expected_state,
                    SQLSTATE;
            END IF;

            RAISE NOTICE 'PASS: %', p_test;
            RETURN;
    END;

    RAISE EXCEPTION
        'FAIL: %. Prohibited operation succeeded.',
        p_test;
END;
$function$;

-- Preserve the original fixture for exact comparison.
CREATE TEMP TABLE original_history
ON COMMIT DROP
AS
SELECT *
FROM public.customer_verification_history
WHERE decision_reference = 'SYNTHETIC-IMMUTABILITY-013';

-- Layer 1: Restricted application privileges.
SET LOCAL ROLE fintrans_app;

SELECT pg_temp.assert_rejected(
    '03. Application history SELECT denied',
    $sql$
        SELECT *
        FROM public.customer_verification_history
    $sql$,
    '42501'
);

SELECT pg_temp.assert_rejected(
    '04. Application history UPDATE denied',
    $sql$
        UPDATE public.customer_verification_history
        SET decision_reference = 'UNAUTHORISED-CHANGE'
        WHERE decision_reference =
            'SYNTHETIC-IMMUTABILITY-013'
    $sql$,
    '42501'
);

SELECT pg_temp.assert_rejected(
    '05. Application history DELETE denied',
    $sql$
        DELETE FROM public.customer_verification_history
        WHERE decision_reference =
            'SYNTHETIC-IMMUTABILITY-013'
    $sql$,
    '42501'
);

SELECT pg_temp.assert_rejected(
    '06. Application history TRUNCATE denied',
    $sql$
        TRUNCATE TABLE public.customer_verification_history
    $sql$,
    '42501'
);

RESET ROLE;

-- Layer 2: Immutability triggers under the table owner.
SELECT pg_temp.assert_rejected(
    '07. Owner history UPDATE blocked',
    $sql$
        UPDATE public.customer_verification_history
        SET decision_reference = 'UNAUTHORISED-CHANGE'
        WHERE decision_reference =
            'SYNTHETIC-IMMUTABILITY-013'
    $sql$,
    '55000'
);

SELECT pg_temp.assert_rejected(
    '08. Owner history DELETE blocked',
    $sql$
        DELETE FROM public.customer_verification_history
        WHERE decision_reference =
            'SYNTHETIC-IMMUTABILITY-013'
    $sql$,
    '55000'
);

SELECT pg_temp.assert_rejected(
    '09. Owner history TRUNCATE blocked',
    $sql$
        TRUNCATE TABLE public.customer_verification_history
    $sql$,
    '55000'
);

-- Verify that both protection triggers remain enabled.
DO $$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM pg_trigger
        WHERE tgrelid =
            'public.customer_verification_history'::regclass
          AND NOT tgisinternal
          AND tgenabled = 'O'
          AND tgname IN (
              'protect_customer_verification_history',
              'protect_customer_verification_history_truncate'
          )
    ) <> 2 THEN
        RAISE EXCEPTION 'FAIL: History protection triggers.';
    END IF;

    RAISE NOTICE 'PASS: 10. Both protection triggers enabled.';
END;
$$;

-- Confirm exact preservation of the original history row.
DO $$
BEGIN
    IF (
        SELECT COUNT(*)
        FROM pg_temp.original_history
    ) <> 1 OR (
        SELECT COUNT(*)
        FROM public.customer_verification_history
        WHERE id IN (
            SELECT id FROM pg_temp.original_history
        )
    ) <> 1 OR EXISTS (
        SELECT *
        FROM pg_temp.original_history

        EXCEPT

        SELECT *
        FROM public.customer_verification_history
        WHERE id IN (
            SELECT id FROM pg_temp.original_history
        )
    ) THEN
        RAISE EXCEPTION 'FAIL: Original history changed.';
    END IF;

    RAISE NOTICE 'PASS: 11. Original history preserved exactly.';
END;
$$;

-- Remove all synthetic changes atomically.
ROLLBACK;

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.users
        WHERE email = 'immutability-013@example.invalid'
    ) OR EXISTS (
        SELECT 1
        FROM public.customer_verification_history
        WHERE decision_reference =
            'SYNTHETIC-IMMUTABILITY-013'
    ) THEN
        RAISE EXCEPTION 'FAIL: Synthetic data remains.';
    END IF;

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'FAIL: Currency baseline changed.';
    END IF;

    RAISE NOTICE
        'PASS: 12. Synthetic data removed; currencies preserved.';
END;
$$;

COMMIT;

\echo 'SUCCESS: ALL 12 HISTORY IMMUTABILITY CHECKS PASSED.'
