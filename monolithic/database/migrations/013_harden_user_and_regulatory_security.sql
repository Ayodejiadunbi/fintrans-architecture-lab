\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- 1. Authorised migration environment

DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unauthorised migration database.';
    END IF;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid = 'public.ledger_accounts'::regclass
       ) THEN
        RAISE EXCEPTION 'Unauthorised migration role.'
            USING ERRCODE = '42501';
    END IF;
END;
$$;

LOCK TABLE
    public.users,
    public.customer_regulatory_profiles,
    public.customer_verification_history
IN SHARE ROW EXCLUSIVE MODE;

-- 2. Controlled administrator verification
--
-- Preserve the row lock until the calling transaction ends.
-- The application must supply an authenticated user identity.

CREATE FUNCTION public.lock_active_administrator(
    p_user_id UUID
)
RETURNS TABLE (
    id UUID,
    role VARCHAR(20),
    is_active BOOLEAN
)
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$

    SELECT u.id, u.role, u.is_active
    FROM public.users AS u
    WHERE u.id = p_user_id
      AND u.role = 'admin'
      AND u.is_active = TRUE
    FOR SHARE OF u;

$function$;

COMMENT ON FUNCTION
    public.lock_active_administrator(UUID)
IS
    'Verifies and locks an active administrator row. '
    'Caller must independently authenticate the user identity.';

REVOKE ALL ON FUNCTION
    public.lock_active_administrator(UUID)
FROM PUBLIC, fintrans_app;

GRANT EXECUTE ON FUNCTION
    public.lock_active_administrator(UUID)
TO fintrans_app;

-- 3. Invalidate compliance following role transitions

CREATE OR REPLACE FUNCTION
    public.initialise_customer_regulatory_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_profile public.customer_regulatory_profiles%ROWTYPE;
    v_reference TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN

        IF OLD.role IS DISTINCT FROM NEW.role THEN

            SELECT *
            INTO v_profile
            FROM public.customer_regulatory_profiles
            WHERE user_id = NEW.id
            FOR UPDATE;

            IF FOUND THEN

                v_reference :=
                    'SIMULATED-ROLE-TRANSITION:'
                    || OLD.role || ':' || NEW.role;

                INSERT INTO public.customer_verification_history (
                    user_id,
                    verification_type,
                    previous_status,
                    new_status,
                    decision_reference
                )
                SELECT
                    NEW.id,
                    d.verification_type,
                    d.previous_status,
                    d.new_status,
                    v_reference
                FROM (
                    VALUES
                        (
                            'KYC',
                            v_profile.kyc_status,
                            'pending'
                        ),
                        (
                            'AML',
                            v_profile.aml_status,
                            'pending'
                        ),
                        (
                            'RISK',
                            v_profile.risk_level,
                            'unassessed'
                        )
                ) AS d(
                    verification_type,
                    previous_status,
                    new_status
                )
                WHERE d.previous_status
                    IS DISTINCT FROM d.new_status;

                UPDATE public.customer_regulatory_profiles
                SET kyc_status = 'pending',
                    aml_status = 'pending',
                    risk_level = 'unassessed',
                    kyc_verified_at = NULL,
                    kyc_expires_at = NULL,
                    aml_screened_at = NULL,
                    updated_at = statement_timestamp()
                WHERE user_id = NEW.id;

            END IF;

        END IF;

    END IF;

    IF NEW.role = 'customer' THEN

        INSERT INTO public.customer_regulatory_profiles (
            user_id
        )
        VALUES (
            NEW.id
        )
        ON CONFLICT (user_id) DO NOTHING;

    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.initialise_customer_regulatory_profile()
FROM PUBLIC, fintrans_app;

-- 4. Enforce least-privilege user registration

REVOKE INSERT, UPDATE
ON TABLE public.users
FROM PUBLIC, fintrans_app;

GRANT INSERT (
    full_name,
    email,
    password_hash
)
ON TABLE public.users
TO fintrans_app;

-- 5. Verify the hardened security configuration

DO $$
DECLARE
    v_column TEXT;
    v_function OID;
BEGIN
    IF has_table_privilege(
        'fintrans_app', 'public.users', 'INSERT'
    ) OR has_table_privilege(
        'fintrans_app', 'public.users', 'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Broad user write privileges remain.';
    END IF;

    RAISE NOTICE 'PASS 01: Broad user write privileges removed.';

    FOREACH v_column IN ARRAY ARRAY[
        'full_name', 'email', 'password_hash'
    ]
    LOOP
        IF NOT has_column_privilege(
            'fintrans_app',
            'public.users',
            v_column,
            'INSERT'
        ) THEN
            RAISE EXCEPTION
                'Missing registration privilege: %.', v_column;
        END IF;
    END LOOP;

    RAISE NOTICE 'PASS 02: Registration privileges preserved.';

    FOREACH v_column IN ARRAY ARRAY[
        'id', 'role', 'is_active',
        'created_at', 'updated_at'
    ]
    LOOP
        IF has_column_privilege(
            'fintrans_app',
            'public.users',
            v_column,
            'INSERT'
        ) THEN
            RAISE EXCEPTION
                'Protected INSERT privilege remains: %.',
                v_column;
        END IF;
    END LOOP;

    RAISE NOTICE 'PASS 03: Protected user columns restricted.';

    IF has_any_column_privilege(
        'fintrans_app', 'public.users', 'UPDATE'
    ) THEN
        RAISE EXCEPTION 'User column UPDATE privileges remain.';
    END IF;

    RAISE NOTICE 'PASS 04: All direct user updates denied.';

    IF NOT has_table_privilege(
        'fintrans_app', 'public.users', 'SELECT'
    ) THEN
        RAISE EXCEPTION 'Authentication read access missing.';
    END IF;

    RAISE NOTICE 'PASS 05: Authentication read access preserved.';

    v_function :=
        'public.lock_active_administrator(uuid)'::regprocedure;

    IF NOT has_function_privilege(
        'fintrans_app', v_function, 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Administrator verification unavailable.';
    END IF;

    RAISE NOTICE 'PASS 06: Controlled administrator verification available.';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc
        WHERE oid = v_function
          AND prosecdef
          AND provolatile = 'v'
          AND proconfig @> ARRAY[
              'search_path=pg_catalog, public, pg_temp'
          ]
    ) THEN
        RAISE EXCEPTION 'Unsafe administrator function configuration.';
    END IF;

    RAISE NOTICE 'PASS 07: Administrator function security verified.';

    IF EXISTS (
        SELECT 1
        FROM pg_proc p
        CROSS JOIN LATERAL aclexplode(
            COALESCE(
                p.proacl,
                acldefault('f', p.proowner)
            )
        ) a
        WHERE p.oid = v_function
          AND a.grantee = 0
          AND a.privilege_type = 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'PUBLIC administrator execution remains.';
    END IF;

    RAISE NOTICE 'PASS 08: PUBLIC administrator execution denied.';

    IF has_function_privilege(
        'fintrans_app',
        'public.initialise_customer_regulatory_profile()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Direct regulatory trigger access remains.';
    END IF;

    RAISE NOTICE 'PASS 09: Regulatory trigger execution restricted.';

    IF EXISTS (
        SELECT 1
        FROM public.users u
        LEFT JOIN public.customer_regulatory_profiles p
            ON p.user_id = u.id
        WHERE u.role = 'customer'
          AND p.user_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Customer regulatory coverage incomplete.';
    END IF;

    RAISE NOTICE 'PASS 10: Customer regulatory coverage preserved.';

    IF (SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active) <> 24 THEN
        RAISE EXCEPTION 'Supported currency baseline changed.';
    END IF;

    RAISE NOTICE 'PASS 11: All 24 active currencies preserved.';
END;
$$;

COMMIT;
