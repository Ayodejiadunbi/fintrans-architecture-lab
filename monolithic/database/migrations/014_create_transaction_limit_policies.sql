\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- ============================================================
-- FINTRANS GLOBAL
-- Migration 014: Transaction limit policy foundation
-- Academic simulation only.
-- ============================================================

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION
            'Migration 014 requires an authorised test database';
    END IF;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid = 'public.ledger_accounts'::regclass
       )
    THEN
        RAISE EXCEPTION
            'Migration 014 requires the database object owner'
            USING ERRCODE = '42501';
    END IF;
END;
$guard$;

-- ============================================================
-- 1. Configurable transaction limit policies
-- ============================================================

CREATE TABLE public.transaction_limit_policies (

    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    country_code VARCHAR(2) NOT NULL
        REFERENCES public.countries(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    service_code VARCHAR(50) NOT NULL
        REFERENCES public.financial_services(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    currency CHAR(3) NOT NULL
        REFERENCES public.currencies(code)
        ON UPDATE RESTRICT
        ON DELETE RESTRICT,

    risk_level VARCHAR(20) NOT NULL,

    single_transaction_limit NUMERIC NOT NULL,

    daily_limit NUMERIC NOT NULL,

    monthly_limit NUMERIC NOT NULL,

    policy_version INTEGER NOT NULL DEFAULT 1,

    policy_reference TEXT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT FALSE,

    is_simulated BOOLEAN NOT NULL DEFAULT TRUE,

    effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    effective_until TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT transaction_limit_risk_check
        CHECK (
            risk_level IN ('low', 'medium')
        ),

    CONSTRAINT transaction_limit_single_amount_check
        CHECK (
            single_transaction_limit > 0
            AND single_transaction_limit < 10000000000000000
            AND single_transaction_limit <> 'NaN'::NUMERIC
        ),

    CONSTRAINT transaction_limit_daily_amount_check
        CHECK (
            daily_limit > 0
            AND daily_limit < 10000000000000000
            AND daily_limit <> 'NaN'::NUMERIC
        ),

    CONSTRAINT transaction_limit_monthly_amount_check
        CHECK (
            monthly_limit > 0
            AND monthly_limit < 10000000000000000
            AND monthly_limit <> 'NaN'::NUMERIC
        ),

    CONSTRAINT transaction_limit_threshold_order_check
        CHECK (
            single_transaction_limit <= daily_limit
            AND daily_limit <= monthly_limit
        ),

    CONSTRAINT transaction_limit_version_check
        CHECK (policy_version > 0),

    CONSTRAINT transaction_limit_reference_check
        CHECK (length(btrim(policy_reference)) > 0),

    CONSTRAINT transaction_limit_simulation_check
        CHECK (is_simulated = TRUE),

    CONSTRAINT transaction_limit_effective_period_check
        CHECK (
            effective_until IS NULL
            OR effective_until > effective_from
        ),

    CONSTRAINT transaction_limit_policy_version_unique
        UNIQUE (
            country_code,
            service_code,
            currency,
            risk_level,
            policy_version
        )
);

-- Permit only one enabled policy per policy scope.
-- Future policy activation must be performed atomically.

CREATE UNIQUE INDEX transaction_limit_one_active_policy_idx
ON public.transaction_limit_policies (
    country_code,
    service_code,
    currency,
    risk_level
)
WHERE is_active = TRUE;

CREATE INDEX transaction_limit_service_idx
ON public.transaction_limit_policies (service_code);

CREATE INDEX transaction_limit_currency_idx
ON public.transaction_limit_policies (currency);

-- ============================================================
-- 2. Currency-specific monetary precision
-- ============================================================

CREATE FUNCTION public.validate_transaction_limit_precision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN

    PERFORM public.validate_currency_precision(
        NEW.single_transaction_limit,
        NEW.currency
    );

    PERFORM public.validate_currency_precision(
        NEW.daily_limit,
        NEW.currency
    );

    PERFORM public.validate_currency_precision(
        NEW.monthly_limit,
        NEW.currency
    );

    RETURN NEW;

END;
$function$;

CREATE TRIGGER enforce_transaction_limit_precision
BEFORE INSERT OR UPDATE OF
    currency,
    single_transaction_limit,
    daily_limit,
    monthly_limit
ON public.transaction_limit_policies
FOR EACH ROW
EXECUTE FUNCTION
    public.validate_transaction_limit_precision();

-- ============================================================
-- 3. Restricted application privileges
-- ============================================================

REVOKE ALL
ON TABLE public.transaction_limit_policies
FROM PUBLIC, fintrans_app;

REVOKE ALL
ON FUNCTION public.validate_transaction_limit_precision()
FROM PUBLIC, fintrans_app;

-- No application privileges are granted at this stage.
-- Future access will use controlled database operations.

COMMENT ON TABLE public.transaction_limit_policies IS
'Versioned simulated transaction limit policies. '
'No real regulatory thresholds are represented.';

COMMENT ON COLUMN
    public.transaction_limit_policies.is_active IS
'Defaults to false. Activation requires controlled policy management.';

COMMENT ON COLUMN
    public.transaction_limit_policies.currency IS
'All three monetary thresholds use this currency.';

COMMENT ON COLUMN
    public.transaction_limit_policies.daily_limit IS
'Proposed cumulative customer limit per UTC calendar day.';

COMMENT ON COLUMN
    public.transaction_limit_policies.monthly_limit IS
'Proposed cumulative customer limit per UTC calendar month.';

-- ============================================================
-- 4. Migration verification
-- ============================================================

DO $verify$
BEGIN

    IF to_regclass(
        'public.transaction_limit_policies'
    ) IS NULL THEN
        RAISE EXCEPTION 'Policy table missing';
    END IF;

    RAISE NOTICE 'PASS: 01. Policy table created';

    IF (
        SELECT COUNT(*)
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'transaction_limit_policies'
    ) <> 15 THEN
        RAISE EXCEPTION 'Unexpected policy column count';
    END IF;

    RAISE NOTICE 'PASS: 02. All 15 policy columns verified';

    IF EXISTS (
        SELECT 1
        FROM public.transaction_limit_policies
    ) THEN
        RAISE EXCEPTION 'Unexpected seeded policy records';
    END IF;

    RAISE NOTICE 'PASS: 03. No unapproved limits seeded';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid =
            'public.transaction_limit_policies'::regclass
          AND tgname = 'enforce_transaction_limit_precision'
          AND tgenabled = 'O'
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'Precision trigger missing';
    END IF;

    RAISE NOTICE 'PASS: 04. Precision trigger enabled';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_index
        WHERE indexrelid =
            'public.transaction_limit_one_active_policy_idx'::regclass
          AND indisunique
          AND indisvalid
          AND indpred IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Active policy uniqueness missing';
    END IF;

    RAISE NOTICE 'PASS: 05. Active policy uniqueness verified';

    IF has_table_privilege(
        'fintrans_app',
        'public.transaction_limit_policies',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
        RAISE EXCEPTION 'Unexpected application table privilege';
    END IF;

    RAISE NOTICE 'PASS: 06. Application table access denied';

    IF has_any_column_privilege(
        'fintrans_app',
        'public.transaction_limit_policies',
        'SELECT,INSERT,UPDATE,REFERENCES'
    ) THEN
        RAISE EXCEPTION 'Unexpected application column privilege';
    END IF;

    RAISE NOTICE 'PASS: 07. Application column access denied';

    IF has_function_privilege(
        'fintrans_app',
        'public.validate_transaction_limit_precision()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Unexpected application function privilege';
    END IF;

    RAISE NOTICE 'PASS: 08. Function execution restricted';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active = TRUE
    ) <> 24 THEN
        RAISE EXCEPTION 'Active currency baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 09. All 24 active currencies preserved';

    IF EXISTS (
        SELECT 1
        FROM public.financial_services
        WHERE is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'Regulatory service baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 10. Default-deny service baseline preserved';

    RAISE NOTICE
        'SUCCESS: ALL 10 TRANSACTION LIMIT MIGRATION CHECKS PASSED.';

END;
$verify$;

COMMIT;
