\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- 1. Migration execution safeguards

DO $$
DECLARE
    v_table_owner NAME;
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION
            'Customer eligibility migration restricted to authorised test databases.';
    END IF;

    SELECT pg_get_userbyid(relowner)
    INTO STRICT v_table_owner
    FROM pg_class
    WHERE oid = 'public.ledger_accounts'::regclass;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> v_table_owner THEN
        RAISE EXCEPTION
            'Only the authorised ledger owner may execute this migration.'
            USING ERRCODE = '42501';
    END IF;
END;
$$;

-- 2. Customer-level eligibility evaluation
--
-- The 90-day AML screening validity period is a simulated
-- academic policy, not a statutory regulatory requirement.
--
-- High-risk customers require additional review and are
-- not automatically eligible.

CREATE FUNCTION public.is_customer_service_eligible(
    p_user_id UUID,
    p_service_code TEXT
)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$

    SELECT EXISTS (
        SELECT 1

        FROM public.users AS u

        JOIN public.customer_regulatory_profiles AS crp
            ON crp.user_id = u.id

        JOIN public.countries AS residence
            ON residence.code = crp.residence_country_code

        JOIN public.countries AS nationality
            ON nationality.code = crp.nationality_country_code

        WHERE u.id = p_user_id

          AND u.role = 'customer'

          AND u.is_active = TRUE

          AND crp.is_simulated = TRUE

          AND crp.kyc_status = 'verified'

          AND crp.kyc_verified_at IS NOT NULL

          AND crp.kyc_verified_at <= statement_timestamp()

          AND crp.kyc_expires_at IS NOT NULL

          AND crp.kyc_expires_at > statement_timestamp()

          AND crp.aml_status = 'cleared'

          AND crp.aml_screened_at IS NOT NULL

          AND crp.aml_screened_at <= statement_timestamp()

          AND crp.aml_screened_at >
              statement_timestamp() - INTERVAL '2160 hours'

          AND crp.risk_level IN ('low', 'medium')

          AND residence.is_active = TRUE

          AND nationality.is_active = TRUE

          AND public.is_country_service_eligible(
              crp.residence_country_code::TEXT,
              p_service_code
          )
    );

$function$;

COMMENT ON FUNCTION
    public.is_customer_service_eligible(UUID, TEXT)
IS
    'Default-deny simulated customer eligibility. '
    'Uses a provisional 90-day AML screening period. '
    'Eligibility does not independently authorise financial transactions.';

-- 3. Restrict eligibility evaluation
--
-- No direct application execution is granted.
-- Future application access requires controlled interfaces.

REVOKE ALL ON FUNCTION
    public.is_customer_service_eligible(UUID, TEXT)
FROM PUBLIC, fintrans_app;

-- 4. Verify initial eligibility state

DO $$
DECLARE
    v_customer_count BIGINT;
    v_service_count BIGINT;
    v_eligible_count BIGINT;
    v_function_oid OID;
BEGIN
    SELECT COUNT(*)
    INTO v_customer_count
    FROM public.customer_regulatory_profiles;

    SELECT COUNT(*)
    INTO v_service_count
    FROM public.financial_services;

    IF v_customer_count = 0 THEN
        RAISE EXCEPTION
            'Customer regulatory profiles are required.';
    END IF;

    IF v_service_count <> 14 THEN
        RAISE EXCEPTION
            'Expected 14 financial service capabilities.';
    END IF;

    RAISE NOTICE
        'PASS 01: % customer profiles available.',
        v_customer_count;

    RAISE NOTICE
        'PASS 02: 14 financial services available.';

    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE kyc_status <> 'pending'
           OR aml_status <> 'pending'
           OR risk_level <> 'unassessed'
           OR is_simulated IS DISTINCT FROM TRUE
    ) THEN
        RAISE EXCEPTION
            'Unexpected initial customer compliance state.';
    END IF;

    RAISE NOTICE
        'PASS 03: Pending customer compliance baseline preserved.';

    SELECT COUNT(*)
    INTO v_eligible_count
    FROM public.customer_regulatory_profiles AS crp
    CROSS JOIN public.financial_services AS fs
    WHERE public.is_customer_service_eligible(
        crp.user_id,
        fs.code
    );

    IF v_eligible_count <> 0 THEN
        RAISE EXCEPTION
            'Initial customer eligibility must deny all combinations.';
    END IF;

    RAISE NOTICE
        'PASS 04: All % customer-service combinations denied.',
        v_customer_count * v_service_count;

    IF public.is_customer_service_eligible(
        NULL,
        'DEPOSIT'
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'NULL customer must be denied.';
    END IF;

    RAISE NOTICE 'PASS 05: NULL customer denied.';

    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE public.is_customer_service_eligible(
            user_id,
            NULL
        ) IS DISTINCT FROM FALSE
    ) THEN
        RAISE EXCEPTION 'NULL service must be denied.';
    END IF;

    RAISE NOTICE 'PASS 06: NULL service denied.';

    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE public.is_customer_service_eligible(
            user_id,
            'UNKNOWN_SERVICE'
        ) IS DISTINCT FROM FALSE
    ) THEN
        RAISE EXCEPTION 'Unknown service must be denied.';
    END IF;

    RAISE NOTICE 'PASS 07: Unknown service denied.';

    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE public.is_customer_service_eligible(
            user_id,
            ''
        ) IS DISTINCT FROM FALSE
    ) THEN
        RAISE EXCEPTION 'Empty service must be denied.';
    END IF;

    RAISE NOTICE 'PASS 08: Empty service denied.';

    v_function_oid :=
        'public.is_customer_service_eligible(uuid,text)'
        ::regprocedure;

    IF has_function_privilege(
        'fintrans_app',
        v_function_oid,
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'Unexpected application eligibility execution privilege.';
    END IF;

    RAISE NOTICE
        'PASS 09: Direct application execution denied.';

    IF EXISTS (
        SELECT 1
        FROM pg_proc AS p
        CROSS JOIN LATERAL aclexplode(
            COALESCE(
                p.proacl,
                acldefault('f', p.proowner)
            )
        ) AS a
        WHERE p.oid = v_function_oid
          AND a.grantee = 0
          AND a.privilege_type = 'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'Unexpected PUBLIC eligibility execution privilege.';
    END IF;

    RAISE NOTICE
        'PASS 10: PUBLIC execution denied.';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc
        WHERE oid = v_function_oid
          AND prosecdef = FALSE
          AND provolatile = 's'
          AND proconfig @> ARRAY[
              'search_path=pg_catalog, public, pg_temp'
          ]
    ) THEN
        RAISE EXCEPTION
            'Unexpected eligibility function security configuration.';
    END IF;

    RAISE NOTICE
        'PASS 11: Eligibility function security configuration verified.';

    IF (SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active) <> 24 THEN
        RAISE EXCEPTION
            'Supported currency baseline changed.';
    END IF;

    RAISE NOTICE
        'PASS 12: All 24 active currencies preserved.';
END;
$$;

COMMIT;
