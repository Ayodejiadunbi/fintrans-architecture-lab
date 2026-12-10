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
            'Customer regulatory migration restricted to authorised test databases.';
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

-- Prevent concurrent user changes during backfill.

LOCK TABLE public.users
IN SHARE ROW EXCLUSIVE MODE;

-- 2. Customer regulatory profiles

CREATE TABLE public.customer_regulatory_profiles (
    user_id UUID PRIMARY KEY,

    residence_country_code VARCHAR(2),

    nationality_country_code VARCHAR(2),

    kyc_status VARCHAR(20) NOT NULL DEFAULT 'pending',

    aml_status VARCHAR(20) NOT NULL DEFAULT 'pending',

    risk_level VARCHAR(20) NOT NULL DEFAULT 'unassessed',

    is_simulated BOOLEAN NOT NULL DEFAULT TRUE,

    kyc_verified_at TIMESTAMPTZ,

    kyc_expires_at TIMESTAMPTZ,

    aml_screened_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_customer_regulatory_user
        FOREIGN KEY (user_id)
        REFERENCES public.users(id)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT fk_customer_residence_country
        FOREIGN KEY (residence_country_code)
        REFERENCES public.countries(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT fk_customer_nationality_country
        FOREIGN KEY (nationality_country_code)
        REFERENCES public.countries(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT valid_customer_kyc_status
        CHECK (
            kyc_status IN (
                'pending',
                'under_review',
                'verified',
                'rejected',
                'expired'
            )
        ),

    CONSTRAINT valid_customer_aml_status
        CHECK (
            aml_status IN (
                'pending',
                'cleared',
                'flagged',
                'blocked'
            )
        ),

    CONSTRAINT valid_customer_risk_level
        CHECK (
            risk_level IN (
                'unassessed',
                'low',
                'medium',
                'high',
                'prohibited'
            )
        ),

    CONSTRAINT simulated_customer_regulation_only
        CHECK (is_simulated = TRUE),

    CONSTRAINT valid_customer_kyc_period
        CHECK (
            kyc_expires_at IS NULL
            OR (
                kyc_verified_at IS NOT NULL
                AND kyc_expires_at > kyc_verified_at
            )
        ),

    CONSTRAINT verified_customer_requirements
        CHECK (
            kyc_status <> 'verified'
            OR (
                residence_country_code IS NOT NULL
                AND nationality_country_code IS NOT NULL
                AND kyc_verified_at IS NOT NULL
                AND kyc_expires_at IS NOT NULL
            )
        ),

    CONSTRAINT screened_customer_requirements
        CHECK (
            aml_status = 'pending'
            OR aml_screened_at IS NOT NULL
        )
);

COMMENT ON TABLE public.customer_regulatory_profiles IS
    'Simulated customer compliance profiles; not actual KYC or AML certification.';

CREATE INDEX idx_customer_regulatory_residence
    ON public.customer_regulatory_profiles(
        residence_country_code
    );

CREATE INDEX idx_customer_regulatory_nationality
    ON public.customer_regulatory_profiles(
        nationality_country_code
    );

-- 3. Append-only customer verification history

CREATE TABLE public.customer_verification_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id UUID NOT NULL,

    verification_type VARCHAR(20) NOT NULL,

    previous_status VARCHAR(20),

    new_status VARCHAR(20) NOT NULL,

    decision_reference TEXT NOT NULL,

    decided_by NAME NOT NULL DEFAULT SESSION_USER,

    is_simulated BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT fk_verification_customer
        FOREIGN KEY (user_id)
        REFERENCES public.customer_regulatory_profiles(user_id)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    CONSTRAINT valid_verification_type
        CHECK (
            verification_type IN (
                'KYC',
                'AML',
                'RISK'
            )
        ),

    CONSTRAINT valid_verification_reference
        CHECK (length(btrim(decision_reference)) > 0),

    CONSTRAINT simulated_verification_only
        CHECK (is_simulated = TRUE),

    CONSTRAINT valid_verification_new_status
        CHECK (
            (
                verification_type = 'KYC'
                AND new_status IN (
                    'pending', 'under_review',
                    'verified', 'rejected', 'expired'
                )
            )
            OR (
                verification_type = 'AML'
                AND new_status IN (
                    'pending', 'cleared',
                    'flagged', 'blocked'
                )
            )
            OR (
                verification_type = 'RISK'
                AND new_status IN (
                    'unassessed', 'low', 'medium',
                    'high', 'prohibited'
                )
            )
        ),

    CONSTRAINT valid_verification_previous_status
        CHECK (
            previous_status IS NULL
            OR (
                verification_type = 'KYC'
                AND previous_status IN (
                    'pending', 'under_review',
                    'verified', 'rejected', 'expired'
                )
            )
            OR (
                verification_type = 'AML'
                AND previous_status IN (
                    'pending', 'cleared',
                    'flagged', 'blocked'
                )
            )
            OR (
                verification_type = 'RISK'
                AND previous_status IN (
                    'unassessed', 'low', 'medium',
                    'high', 'prohibited'
                )
            )
        )
);

CREATE INDEX idx_customer_verification_history
    ON public.customer_verification_history(
        user_id,
        created_at
    );

COMMENT ON TABLE public.customer_verification_history IS
    'Append-only history of simulated customer compliance decisions.';

-- 4. Protect verification history

CREATE TRIGGER protect_customer_verification_history
BEFORE UPDATE OR DELETE
ON public.customer_verification_history
FOR EACH ROW
EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE TRIGGER protect_customer_verification_history_truncate
BEFORE TRUNCATE
ON public.customer_verification_history
FOR EACH STATEMENT
EXECUTE FUNCTION public.prevent_financial_truncate();

-- 5. Backfill existing customer profiles

INSERT INTO public.customer_regulatory_profiles (
    user_id
)
SELECT id
FROM public.users
WHERE role = 'customer'
ORDER BY id;

-- 6. Automatically initialise new customer profiles

CREATE FUNCTION public.initialise_customer_regulatory_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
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

CREATE TRIGGER initialise_customer_regulatory_profile
AFTER INSERT OR UPDATE OF role
ON public.users
FOR EACH ROW
EXECUTE FUNCTION
    public.initialise_customer_regulatory_profile();

-- 7. Restrict application access

REVOKE ALL ON TABLE
    public.customer_regulatory_profiles,
    public.customer_verification_history
FROM PUBLIC, fintrans_app;

-- No direct application access is granted at this stage.
-- Future access must use controlled, ownership-aware interfaces.

-- 8. Validate the initial compliance baseline

DO $$
DECLARE
    v_customer_count BIGINT;
    v_profile_count BIGINT;
BEGIN
    SELECT COUNT(*)
    INTO v_customer_count
    FROM public.users
    WHERE role = 'customer';

    SELECT COUNT(*)
    INTO v_profile_count
    FROM public.customer_regulatory_profiles;

    IF v_customer_count <> v_profile_count THEN
        RAISE EXCEPTION
            'Customer regulatory profile count mismatch.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.users u
        LEFT JOIN public.customer_regulatory_profiles p
            ON p.user_id = u.id
        WHERE u.role = 'customer'
          AND p.user_id IS NULL
    ) THEN
        RAISE EXCEPTION
            'Customer without regulatory profile.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE kyc_status <> 'pending'
           OR aml_status <> 'pending'
           OR risk_level <> 'unassessed'
           OR is_simulated IS DISTINCT FROM TRUE
           OR residence_country_code IS NOT NULL
           OR nationality_country_code IS NOT NULL
           OR kyc_verified_at IS NOT NULL
           OR kyc_expires_at IS NOT NULL
           OR aml_screened_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION
            'Unsafe initial customer compliance state.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles p
        JOIN public.users u ON u.id = p.user_id
        WHERE u.role <> 'customer'
    ) THEN
        RAISE EXCEPTION
            'Unexpected non-customer regulatory profile.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.customer_verification_history
    ) THEN
        RAISE EXCEPTION
            'Unexpected initial verification history.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.customer_regulatory_profiles',
            'public.customer_verification_history'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'SELECT', 'INSERT', 'UPDATE', 'DELETE',
            'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'
        ]) AS p(privilege)
        WHERE has_table_privilege(
            'fintrans_app',
            t.table_name,
            p.privilege
        )
    ) THEN
        RAISE EXCEPTION
            'Unexpected application compliance table privilege.';
    END IF;

    RAISE NOTICE
        'PASS: % existing customer profiles initialised.',
        v_profile_count;

    RAISE NOTICE 'PASS: All customers have regulatory profiles.';
    RAISE NOTICE 'PASS: Default-deny compliance baseline.';
    RAISE NOTICE 'PASS: Unknown country information preserved.';
    RAISE NOTICE 'PASS: Administrator-only accounts excluded.';
    RAISE NOTICE 'PASS: No fabricated verification decisions.';
    RAISE NOTICE 'PASS: Direct application access denied.';
END;
$$;

COMMIT;
