\set ON_ERROR_STOP on

BEGIN;

DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test', 'fintrans_rollback_test')
       OR current_user <> pg_get_userbyid((
           SELECT relowner FROM pg_class WHERE oid = 'public.transaction_limit_policies'::regclass
       ))
       OR EXISTS (SELECT 1 FROM public.transaction_limit_policies)
       OR EXISTS (SELECT 1 FROM public.financial_services WHERE is_active)
    THEN
        RAISE EXCEPTION 'Expected an isolated, inactive test database without limit policies';
    END IF;
END;
$guard$;

UPDATE public.regulatory_profiles
SET status = 'permitted',
    effective_from = clock_timestamp() - INTERVAL '1 day',
    effective_until = NULL
WHERE country_code = 'GB';

UPDATE public.financial_services SET is_active = TRUE
WHERE code IN ('DEPOSIT', 'WITHDRAWAL', 'DOMESTIC_TRANSFER');

INSERT INTO public.service_eligibility (
    country_code, service_code, is_allowed, policy_reference, effective_from
)
SELECT 'GB', code, TRUE, 'SYNTHETIC-API-TEST', clock_timestamp() - INTERVAL '1 day'
FROM public.financial_services
WHERE code IN ('DEPOSIT', 'WITHDRAWAL', 'DOMESTIC_TRANSFER')
ON CONFLICT (country_code, service_code) DO UPDATE
SET is_allowed = TRUE,
    policy_reference = EXCLUDED.policy_reference,
    effective_from = EXCLUDED.effective_from,
    effective_until = NULL;

INSERT INTO public.transaction_limit_policies (
    country_code, service_code, currency, risk_level,
    single_transaction_limit, daily_limit, monthly_limit,
    policy_reference, is_active, effective_from
)
SELECT 'GB', service.code, currency.code, 'low',
       1000000000, 10000000000, 100000000000,
       'SYNTHETIC-API-TEST', TRUE, clock_timestamp() - INTERVAL '1 day'
FROM public.financial_services AS service
CROSS JOIN public.currencies AS currency
WHERE service.code IN ('DEPOSIT', 'WITHDRAWAL', 'DOMESTIC_TRANSFER')
  AND currency.is_active;

INSERT INTO public.transaction_limit_policies (
    country_code, service_code, currency, risk_level,
    single_transaction_limit, daily_limit, monthly_limit,
    policy_reference, is_active, effective_from
)
VALUES ('GB', 'DEPOSIT', 'GBP', 'medium', 100, 100, 120,
        'SYNTHETIC-API-TEST', TRUE, clock_timestamp() - INTERVAL '1 day');

-- The administrator concurrency suite requires its own durable,
-- isolated synthetic fixture before Node starts parallel test files.
INSERT INTO public.users (full_name, email, password_hash, role)
VALUES ('FinTrans Test Administrator',
        'admin-' || gen_random_uuid() || '@example.com',
        'synthetic-unusable-password-hash',
        'admin');

COMMIT;
