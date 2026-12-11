\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unauthorised test database';
    END IF;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid =
               'public.transaction_limit_policies'::regclass
       )
    THEN
        RAISE EXCEPTION 'Database owner required'
            USING ERRCODE = '42501';
    END IF;
END;
$guard$;

-- Customer-level cumulative usage.
-- Policy changes must not reset accumulated usage.

CREATE TABLE public.customer_transaction_limit_usage (
    user_id UUID NOT NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    service_code VARCHAR(50) NOT NULL
        REFERENCES public.financial_services(code)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    currency CHAR(3) NOT NULL
        REFERENCES public.currencies(code)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    period_type VARCHAR(10) NOT NULL
        CHECK (period_type IN ('daily', 'monthly')),

    period_start DATE NOT NULL,

    consumed_amount NUMERIC NOT NULL DEFAULT 0
        CHECK (
            consumed_amount >= 0
            AND consumed_amount < 10000000000000000
            AND consumed_amount <> 'NaN'::NUMERIC
        ),

    transaction_count BIGINT NOT NULL DEFAULT 0
        CHECK (transaction_count >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    PRIMARY KEY (
        user_id,
        service_code,
        currency,
        period_type,
        period_start
    ),

    CHECK (
        period_type <> 'monthly'
        OR EXTRACT(DAY FROM period_start) = 1
    ),

    CHECK (
        (transaction_count = 0 AND consumed_amount = 0)
        OR
        (transaction_count > 0 AND consumed_amount > 0)
    )
);

-- One consumption record per financial transaction.
-- Preserve the policy and threshold snapshot for audit.

CREATE TABLE public.transaction_limit_consumptions (
    transaction_id UUID PRIMARY KEY
        REFERENCES public.transactions(id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    user_id UUID NOT NULL
        REFERENCES public.users(id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    policy_id UUID NOT NULL
        REFERENCES public.transaction_limit_policies(id)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    country_code VARCHAR(2) NOT NULL
        REFERENCES public.countries(code)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    service_code VARCHAR(50) NOT NULL
        REFERENCES public.financial_services(code)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    currency CHAR(3) NOT NULL
        REFERENCES public.currencies(code)
        ON DELETE RESTRICT ON UPDATE RESTRICT,

    risk_level VARCHAR(20) NOT NULL
        CHECK (risk_level IN ('low', 'medium')),

    policy_version INTEGER NOT NULL
        CHECK (policy_version > 0),

    amount NUMERIC NOT NULL
        CHECK (
            amount > 0
            AND amount < 10000000000000000
            AND amount <> 'NaN'::NUMERIC
        ),

    single_transaction_limit NUMERIC NOT NULL,

    daily_limit NUMERIC NOT NULL,

    monthly_limit NUMERIC NOT NULL,

    daily_period_start DATE NOT NULL,

    monthly_period_start DATE NOT NULL,

    consumed_at TIMESTAMPTZ NOT NULL,

    CHECK (
        amount <= single_transaction_limit
        AND single_transaction_limit <= daily_limit
        AND daily_limit <= monthly_limit
        AND monthly_limit < 10000000000000000
    ),

    CHECK (
        daily_period_start =
            (consumed_at AT TIME ZONE 'UTC')::DATE
    ),

    CHECK (
        monthly_period_start =
            date_trunc(
                'month',
                consumed_at AT TIME ZONE 'UTC'
            )::DATE
    )
);

CREATE INDEX transaction_limit_consumption_customer_idx
ON public.transaction_limit_consumptions (
    user_id,
    service_code,
    currency,
    consumed_at
);

CREATE INDEX transaction_limit_consumption_policy_idx
ON public.transaction_limit_consumptions (policy_id);

-- Currency precision enforcement.

CREATE FUNCTION public.validate_limit_usage_precision()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    PERFORM public.validate_currency_precision(
        NEW.consumed_amount,
        NEW.currency
    );

    RETURN NEW;
END;
$function$;

CREATE TRIGGER enforce_limit_usage_precision
BEFORE INSERT OR UPDATE
ON public.customer_transaction_limit_usage
FOR EACH ROW
EXECUTE FUNCTION public.validate_limit_usage_precision();

CREATE FUNCTION public.validate_limit_consumption_precision()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    PERFORM public.validate_currency_precision(
        NEW.amount, NEW.currency
    );

    PERFORM public.validate_currency_precision(
        NEW.single_transaction_limit, NEW.currency
    );

    PERFORM public.validate_currency_precision(
        NEW.daily_limit, NEW.currency
    );

    PERFORM public.validate_currency_precision(
        NEW.monthly_limit, NEW.currency
    );

    RETURN NEW;
END;
$function$;

CREATE TRIGGER enforce_limit_consumption_precision
BEFORE INSERT
ON public.transaction_limit_consumptions
FOR EACH ROW
EXECUTE FUNCTION
    public.validate_limit_consumption_precision();

-- Protect consumption history.

CREATE TRIGGER protect_limit_consumption_history
BEFORE UPDATE OR DELETE
ON public.transaction_limit_consumptions
FOR EACH ROW
EXECUTE FUNCTION public.prevent_ledger_modification();

CREATE TRIGGER protect_limit_consumption_truncate
BEFORE TRUNCATE
ON public.transaction_limit_consumptions
FOR EACH STATEMENT
EXECUTE FUNCTION public.prevent_financial_truncate();

CREATE TRIGGER protect_limit_usage_truncate
BEFORE TRUNCATE
ON public.customer_transaction_limit_usage
FOR EACH STATEMENT
EXECUTE FUNCTION public.prevent_financial_truncate();

-- No direct application access.

REVOKE ALL ON TABLE
    public.customer_transaction_limit_usage,
    public.transaction_limit_consumptions
FROM PUBLIC, fintrans_app;

REVOKE ALL ON FUNCTION
    public.validate_limit_usage_precision(),
    public.validate_limit_consumption_precision()
FROM PUBLIC, fintrans_app;

COMMENT ON TABLE
    public.customer_transaction_limit_usage IS
'Customer-level cumulative monetary usage in UTC periods.';

COMMENT ON TABLE
    public.transaction_limit_consumptions IS
'Immutable transaction allowance consumption history.';

DO $verify$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.customer_transaction_limit_usage
    ) OR EXISTS (
        SELECT 1
        FROM public.transaction_limit_consumptions
    ) THEN
        RAISE EXCEPTION 'Unexpected usage records';
    END IF;

    RAISE NOTICE 'PASS: 01. Empty usage baseline';

    IF has_table_privilege(
        'fintrans_app',
        'public.customer_transaction_limit_usage',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) OR has_table_privilege(
        'fintrans_app',
        'public.transaction_limit_consumptions',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'
    ) THEN
        RAISE EXCEPTION 'Unexpected application access';
    END IF;

    RAISE NOTICE 'PASS: 02. Application access restricted';

    IF (
        SELECT COUNT(*)
        FROM pg_trigger
        WHERE tgrelid IN (
            'public.customer_transaction_limit_usage'::regclass,
            'public.transaction_limit_consumptions'::regclass
        )
        AND NOT tgisinternal
        AND tgenabled = 'O'
    ) <> 5 THEN
        RAISE EXCEPTION 'Expected five enabled triggers';
    END IF;

    RAISE NOTICE 'PASS: 03. Five protection triggers enabled';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 04. All 24 currencies preserved';

    RAISE NOTICE
        'SUCCESS: TRANSACTION LIMIT USAGE FOUNDATION VERIFIED';
END;
$verify$;

COMMIT;
