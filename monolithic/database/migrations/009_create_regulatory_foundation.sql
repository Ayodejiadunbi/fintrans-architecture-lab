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
            'Regulatory migration restricted to authorised test databases.';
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

-- 2. Country regulatory profiles

CREATE TABLE public.regulatory_profiles (
    country_code VARCHAR(2) PRIMARY KEY,

    status VARCHAR(20) NOT NULL DEFAULT 'restricted',

    policy_version INTEGER NOT NULL DEFAULT 1,

    policy_reference TEXT NOT NULL,

    is_simulated BOOLEAN NOT NULL DEFAULT TRUE,

    effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),

    effective_until TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_regulatory_country
        FOREIGN KEY (country_code)
        REFERENCES public.countries(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT valid_regulatory_status
        CHECK (
            status IN (
                'restricted',
                'permitted',
                'suspended',
                'prohibited'
            )
        ),

    CONSTRAINT valid_regulatory_policy_version
        CHECK (policy_version > 0),

    CONSTRAINT valid_regulatory_policy_reference
        CHECK (length(btrim(policy_reference)) > 0),

    CONSTRAINT simulated_regulatory_policy_only
        CHECK (is_simulated = TRUE),

    CONSTRAINT valid_regulatory_effective_period
        CHECK (
            effective_until IS NULL
            OR effective_until > effective_from
        )
);

COMMENT ON TABLE public.regulatory_profiles IS
    'Simulated jurisdiction policies; not actual regulatory authorisation.';

-- 3. Internal financial capability catalogue

CREATE TABLE public.financial_services (
    code VARCHAR(50) PRIMARY KEY,

    name VARCHAR(100) NOT NULL,

    description TEXT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT FALSE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT valid_financial_service_code
        CHECK (code ~ '^[A-Z][A-Z0-9_]{1,49}$'),

    CONSTRAINT valid_financial_service_name
        CHECK (length(btrim(name)) > 0),

    CONSTRAINT valid_financial_service_description
        CHECK (length(btrim(description)) > 0)
);

COMMENT ON TABLE public.financial_services IS
    'Internal financial capabilities, not additional FinTrans applications.';

-- 4. Country-specific service eligibility

CREATE TABLE public.service_eligibility (
    country_code VARCHAR(2) NOT NULL,

    service_code VARCHAR(50) NOT NULL,

    is_allowed BOOLEAN NOT NULL DEFAULT FALSE,

    policy_reference TEXT NOT NULL,

    effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),

    effective_until TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT service_eligibility_pkey
        PRIMARY KEY (country_code, service_code),

    CONSTRAINT fk_eligibility_regulatory_profile
        FOREIGN KEY (country_code)
        REFERENCES public.regulatory_profiles(country_code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT fk_eligibility_financial_service
        FOREIGN KEY (service_code)
        REFERENCES public.financial_services(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT valid_eligibility_policy_reference
        CHECK (length(btrim(policy_reference)) > 0),

    CONSTRAINT valid_eligibility_effective_period
        CHECK (
            effective_until IS NULL
            OR effective_until > effective_from
        )
);

CREATE INDEX idx_service_eligibility_service
    ON public.service_eligibility(service_code);

-- 5. Initialise all countries as restricted

INSERT INTO public.regulatory_profiles (
    country_code,
    status,
    policy_reference
)
SELECT
    code,
    'restricted',
    'FINTRANS-SIMULATED-DEFAULT-DENY-V1'
FROM public.countries
ORDER BY code;

-- 6. Protect regulatory policy structures

REVOKE ALL ON TABLE
    public.regulatory_profiles,
    public.financial_services,
    public.service_eligibility
FROM PUBLIC, fintrans_app;

GRANT SELECT ON TABLE
    public.regulatory_profiles,
    public.financial_services,
    public.service_eligibility
TO fintrans_app;

-- 7. Validate initial regulatory state

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.regulatory_profiles) <> 249 THEN
        RAISE EXCEPTION
            'Expected 249 regulatory profiles.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.regulatory_profiles
        WHERE status <> 'restricted'
           OR is_simulated IS DISTINCT FROM TRUE
    ) THEN
        RAISE EXCEPTION
            'Initial regulatory profiles must be restricted and simulated.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.service_eligibility
    ) THEN
        RAISE EXCEPTION
            'Initial service eligibility must contain no permissions.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.financial_services
    ) THEN
        RAISE EXCEPTION
            'Initial financial service catalogue must be empty.';
    END IF;

    IF (SELECT COUNT(*) FROM public.currencies) <> 24
       OR (
           SELECT COUNT(*)
           FROM public.currencies
           WHERE is_active
       ) <> 24 THEN
        RAISE EXCEPTION
            'Supported currency baseline has changed.';
    END IF;

    RAISE NOTICE 'PASS: 249 regulatory profiles.';
    RAISE NOTICE 'PASS: All jurisdictions initially restricted.';
    RAISE NOTICE 'PASS: No service permissions granted.';
    RAISE NOTICE 'PASS: Simulated regulatory policies only.';
    RAISE NOTICE 'PASS: 24 active currencies preserved.';
END;
$$;

COMMIT;
