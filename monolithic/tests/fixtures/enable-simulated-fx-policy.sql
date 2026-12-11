\set ON_ERROR_STOP on
BEGIN;
DO $guard$
BEGIN
    IF current_database() NOT IN ('fintrans_integration_test', 'fintrans_rollback_test') THEN
        RAISE EXCEPTION 'FX fixture requires an isolated test database';
    END IF;
END;
$guard$;
UPDATE public.financial_services SET is_active = TRUE WHERE code = 'CURRENCY_EXCHANGE';
INSERT INTO public.service_eligibility (country_code, service_code, is_allowed, policy_reference, effective_from)
VALUES ('GB', 'CURRENCY_EXCHANGE', TRUE, 'SYNTHETIC-FX-TEST', clock_timestamp() - INTERVAL '1 day');
INSERT INTO public.transaction_limit_policies (
    country_code, service_code, currency, risk_level,
    single_transaction_limit, daily_limit, monthly_limit, policy_reference, is_active, effective_from
)
VALUES ('GB', 'CURRENCY_EXCHANGE', 'GBP', 'low', 100, 100, 120,
        'SYNTHETIC-FX-TEST', TRUE, clock_timestamp() - INTERVAL '1 day');
COMMIT;
