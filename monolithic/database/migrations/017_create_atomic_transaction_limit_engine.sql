-- Migration 017: Atomic transaction limit consumption engine.
-- Academic simulation only.
-- Application integration and enforcement require subsequent migrations.

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) OR CURRENT_USER <> 'ayodejiadunbi' THEN
        RAISE EXCEPTION 'Unauthorised migration environment';
    END IF;
END;
$guard$;

CREATE FUNCTION public.consume_transaction_limit(
    p_transaction_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_transaction public.transactions%ROWTYPE;
    v_account public.accounts%ROWTYPE;
    v_profile public.customer_regulatory_profiles%ROWTYPE;
    v_policy public.transaction_limit_policies%ROWTYPE;
    v_service VARCHAR(50);
    v_account_id UUID;
    v_now TIMESTAMPTZ;
    v_day DATE;
    v_month DATE;
    v_period_type VARCHAR(10);
    v_period_start DATE;
    v_limit NUMERIC;
    v_consumed NUMERIC;
BEGIN
    -- Lock the authoritative transaction.
    SELECT *
    INTO v_transaction
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Transaction not found'
            USING ERRCODE = '22023';
    END IF;

    IF v_transaction.status <> 'pending'
       OR v_transaction.reversal_of_transaction_id IS NOT NULL
    THEN
        RAISE EXCEPTION 'Transaction is not eligible for consumption'
            USING ERRCODE = '55000';
    END IF;

    -- Derive the service and responsible account.
    CASE v_transaction.transaction_type
        WHEN 'deposit' THEN
            v_service := 'DEPOSIT';
            v_account_id := v_transaction.destination_account_id;

        WHEN 'withdrawal' THEN
            v_service := 'WITHDRAWAL';
            v_account_id := v_transaction.source_account_id;

        WHEN 'transfer' THEN
            v_service := 'DOMESTIC_TRANSFER';
            v_account_id := v_transaction.source_account_id;

        ELSE
            RAISE EXCEPTION 'Unsupported transaction type'
                USING ERRCODE = '22023';
    END CASE;

    SELECT *
    INTO v_account
    FROM public.accounts
    WHERE id = v_account_id
    FOR SHARE;

    IF NOT FOUND
       OR NOT v_account.is_active
       OR v_account.currency <> v_transaction.currency
    THEN
        RAISE EXCEPTION 'Invalid transaction account'
            USING ERRCODE = '23514';
    END IF;

    -- Serialise allowance consumption across customer accounts.
    PERFORM 1
    FROM public.users
    WHERE id = v_account.user_id
      AND role = 'customer'
      AND is_active
    FOR NO KEY UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer is not eligible'
            USING ERRCODE = '42501';
    END IF;

    SELECT *
    INTO v_profile
    FROM public.customer_regulatory_profiles
    WHERE user_id = v_account.user_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Regulatory profile not found'
            USING ERRCODE = '42501';
    END IF;

    -- Protect regulatory reference data during evaluation.
    PERFORM 1
    FROM public.countries
    WHERE code IN (
        v_profile.residence_country_code,
        v_profile.nationality_country_code
    )
    ORDER BY code
    FOR SHARE;

    PERFORM 1
    FROM public.regulatory_profiles
    WHERE country_code = v_profile.residence_country_code
    FOR SHARE;

    PERFORM 1
    FROM public.financial_services
    WHERE code = v_service
    FOR SHARE;

    PERFORM 1
    FROM public.service_eligibility
    WHERE country_code = v_profile.residence_country_code
      AND service_code = v_service
    FOR SHARE;

    IF NOT public.is_customer_service_eligible(
        v_account.user_id,
        v_service
    ) THEN
        RAISE EXCEPTION 'Customer regulatory eligibility denied'
            USING ERRCODE = '42501';
    END IF;

    PERFORM public.validate_active_currency(
        v_transaction.currency
    );

    PERFORM public.validate_currency_precision(
        v_transaction.amount,
        v_transaction.currency
    );

    -- Select and lock the applicable policy.
    SELECT *
    INTO v_policy
    FROM public.transaction_limit_policies
    WHERE country_code = v_profile.residence_country_code
      AND service_code = v_service
      AND currency = v_transaction.currency
      AND risk_level = v_profile.risk_level
      AND is_active
      AND is_simulated
      AND effective_from <= clock_timestamp()
      AND (
          effective_until IS NULL
          OR effective_until > clock_timestamp()
      )
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No applicable transaction limit policy'
            USING ERRCODE = '42501';
    END IF;

    -- Evaluate time-sensitive eligibility after regulatory locks.
    v_now := clock_timestamp();

    IF v_profile.kyc_status <> 'verified'
       OR v_profile.kyc_verified_at IS NULL
       OR v_profile.kyc_verified_at > v_now
       OR v_profile.kyc_expires_at IS NULL
       OR v_profile.kyc_expires_at <= v_now
       OR v_profile.aml_status <> 'cleared'
       OR v_profile.aml_screened_at IS NULL
       OR v_profile.aml_screened_at > v_now
       OR v_profile.aml_screened_at <=
          v_now - INTERVAL '2160 hours'
    THEN
        RAISE EXCEPTION 'Customer verification expired or invalid'
            USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.regulatory_profiles rp
        JOIN public.service_eligibility se
            ON se.country_code = rp.country_code
        WHERE rp.country_code = v_profile.residence_country_code
          AND se.service_code = v_service
          AND rp.status = 'permitted'
          AND rp.is_simulated
          AND se.is_allowed
          AND rp.effective_from <= v_now
          AND (
              rp.effective_until IS NULL
              OR rp.effective_until > v_now
          )
          AND se.effective_from <= v_now
          AND (
              se.effective_until IS NULL
              OR se.effective_until > v_now
          )
    ) THEN
        RAISE EXCEPTION 'Regulatory permission expired or invalid'
            USING ERRCODE = '42501';
    END IF;

    IF v_policy.effective_from > v_now
       OR (
           v_policy.effective_until IS NOT NULL
           AND v_policy.effective_until <= v_now
       )
    THEN
        RAISE EXCEPTION 'Transaction limit policy expired'
            USING ERRCODE = '42501';
    END IF;

    IF v_transaction.amount <= 0
       OR v_transaction.amount >
          v_policy.single_transaction_limit
    THEN
        RAISE EXCEPTION 'Single transaction limit exceeded'
            USING ERRCODE = '23514';
    END IF;

    -- Prevent duplicate allowance consumption.
    IF EXISTS (
        SELECT 1
        FROM public.transaction_limit_consumptions
        WHERE transaction_id = p_transaction_id
    ) THEN
        RAISE EXCEPTION 'Transaction allowance already consumed'
            USING ERRCODE = '23505';
    END IF;

    -- Calculate UTC accounting periods.
    v_day := (v_now AT TIME ZONE 'UTC')::DATE;

    v_month := date_trunc(
        'month',
        v_now AT TIME ZONE 'UTC'
    )::DATE;

    -- Always acquire usage locks in the same order.
    FOREACH v_period_type IN ARRAY
        ARRAY['daily', 'monthly']
    LOOP
        IF v_period_type = 'daily' THEN
            v_period_start := v_day;
            v_limit := v_policy.daily_limit;
        ELSE
            v_period_start := v_month;
            v_limit := v_policy.monthly_limit;
        END IF;

        INSERT INTO public.customer_transaction_limit_usage (
            user_id,
            service_code,
            currency,
            period_type,
            period_start
        )
        VALUES (
            v_account.user_id,
            v_service,
            v_transaction.currency,
            v_period_type,
            v_period_start
        )
        ON CONFLICT (
            user_id,
            service_code,
            currency,
            period_type,
            period_start
        ) DO NOTHING;

        SELECT consumed_amount
        INTO STRICT v_consumed
        FROM public.customer_transaction_limit_usage
        WHERE user_id = v_account.user_id
          AND service_code = v_service
          AND currency = v_transaction.currency
          AND period_type = v_period_type
          AND period_start = v_period_start
        FOR UPDATE;

        IF v_consumed + v_transaction.amount > v_limit THEN
            RAISE EXCEPTION '% transaction limit exceeded',
                v_period_type
                USING ERRCODE = '23514';
        END IF;

        UPDATE public.customer_transaction_limit_usage
        SET consumed_amount =
                consumed_amount + v_transaction.amount,
            transaction_count = transaction_count + 1,
            updated_at = v_now
        WHERE user_id = v_account.user_id
          AND service_code = v_service
          AND currency = v_transaction.currency
          AND period_type = v_period_type
          AND period_start = v_period_start;
    END LOOP;

    -- Preserve the exact policy applied to the transaction.
    INSERT INTO public.transaction_limit_consumptions (
        transaction_id,
        user_id,
        policy_id,
        country_code,
        service_code,
        currency,
        risk_level,
        policy_version,
        amount,
        single_transaction_limit,
        daily_limit,
        monthly_limit,
        daily_period_start,
        monthly_period_start,
        consumed_at
    )
    VALUES (
        p_transaction_id,
        v_account.user_id,
        v_policy.id,
        v_policy.country_code,
        v_service,
        v_transaction.currency,
        v_policy.risk_level,
        v_policy.policy_version,
        v_transaction.amount,
        v_policy.single_transaction_limit,
        v_policy.daily_limit,
        v_policy.monthly_limit,
        v_day,
        v_month,
        v_now
    );
END;
$function$;

-- Keep the engine inaccessible to the application until
-- historical reconciliation and mandatory enforcement are ready.
REVOKE ALL ON FUNCTION
    public.consume_transaction_limit(UUID)
FROM PUBLIC, fintrans_app;

COMMENT ON FUNCTION public.consume_transaction_limit(UUID) IS
'Internal simulated atomic allowance engine. Requires historical
reconciliation, transaction consistency enforcement and application
integration before activation.';

DO $verify$
BEGIN
    IF to_regprocedure(
        'public.consume_transaction_limit(uuid)'
    ) IS NULL THEN
        RAISE EXCEPTION 'Atomic consumption function missing';
    END IF;

    RAISE NOTICE 'PASS: 01. Atomic consumption function created';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_proc
        WHERE oid = 'public.consume_transaction_limit(uuid)'::regprocedure
          AND prosecdef
          AND provolatile = 'v'
    ) THEN
        RAISE EXCEPTION 'Incorrect function security configuration';
    END IF;

    RAISE NOTICE 'PASS: 02. Function security configuration verified';

    IF has_function_privilege(
        'fintrans_app',
        'public.consume_transaction_limit(uuid)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Premature application access';
    END IF;

    RAISE NOTICE 'PASS: 03. Premature application access prevented';

    IF EXISTS (
        SELECT 1
        FROM public.transaction_limit_consumptions
    ) OR EXISTS (
        SELECT 1
        FROM public.customer_transaction_limit_usage
    ) THEN
        RAISE EXCEPTION 'Unexpected usage records';
    END IF;

    RAISE NOTICE 'PASS: 04. Existing usage baseline preserved';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 05. All 24 currencies preserved';

    RAISE NOTICE 'SUCCESS: ATOMIC LIMIT ENGINE FOUNDATION CREATED';
END;
$verify$;

COMMIT;
