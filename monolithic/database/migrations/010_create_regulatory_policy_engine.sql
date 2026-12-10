\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- 1. Migration safeguards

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
            'Policy migration restricted to authorised test databases.';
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

-- 2. Financial capability catalogue

INSERT INTO public.financial_services (
    code, name, description, is_active
)
VALUES
    ('ACCOUNT_OPENING', 'Account Opening', 'Creation of customer financial accounts.', FALSE),
    ('DEPOSIT', 'Deposit', 'Adding funds to financial accounts.', FALSE),
    ('WITHDRAWAL', 'Withdrawal', 'Withdrawal of available account funds.', FALSE),
    ('DOMESTIC_TRANSFER', 'Domestic Transfer', 'Financial transfers within a jurisdiction.', FALSE),
    ('INTERNATIONAL_TRANSFER', 'International Transfer', 'Cross-border financial transfers and remittance.', FALSE),
    ('CURRENCY_EXCHANGE', 'Currency Exchange', 'Conversion between supported currencies.', FALSE),
    ('MOBILE_MONEY', 'Mobile Money', 'Financial transactions through mobile money services.', FALSE),
    ('BILL_PAYMENT', 'Bill Payment', 'Payment of supported bills and utilities.', FALSE),
    ('SAVINGS', 'Savings', 'Customer savings products and services.', FALSE),
    ('MERCHANT_PAYMENT', 'Merchant Payment', 'Payments for merchant goods and services.', FALSE),
    ('PROTECTED_PAYMENT', 'Protected Payment', 'Conditional purchase and business payments.', FALSE),
    ('CARD_ISSUANCE', 'Card Issuance', 'Issuance of virtual and physical cards.', FALSE),
    ('CARD_PAYMENT', 'Card Payment', 'Financial transactions using payment cards.', FALSE),
    ('MERCHANT_SETTLEMENT', 'Merchant Settlement', 'Settlement of eligible merchant payment balances.', FALSE);

-- 3. Default-deny regulatory evaluation

CREATE FUNCTION public.is_country_service_eligible(
    p_country_code TEXT,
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
        FROM public.countries AS c
        JOIN public.regulatory_profiles AS rp
            ON rp.country_code = c.code
        JOIN public.service_eligibility AS se
            ON se.country_code = rp.country_code
        JOIN public.financial_services AS fs
            ON fs.code = se.service_code

        WHERE c.code = p_country_code
          AND fs.code = p_service_code
          AND c.is_active = TRUE
          AND rp.status = 'permitted'
          AND rp.is_simulated = TRUE
          AND rp.effective_from <= statement_timestamp()
          AND (
              rp.effective_until IS NULL
              OR rp.effective_until > statement_timestamp()
          )
          AND fs.is_active = TRUE
          AND se.is_allowed = TRUE
          AND se.effective_from <= statement_timestamp()
          AND (
              se.effective_until IS NULL
              OR se.effective_until > statement_timestamp()
          )
    );

$function$;

COMMENT ON FUNCTION
    public.is_country_service_eligible(TEXT, TEXT)
IS
    'Default-deny simulated country-service eligibility.
     A true result does not independently authorise a transaction.';

-- 4. Function execution permissions

REVOKE ALL ON FUNCTION
    public.is_country_service_eligible(TEXT, TEXT)
FROM PUBLIC, fintrans_app;

GRANT EXECUTE ON FUNCTION
    public.is_country_service_eligible(TEXT, TEXT)
TO fintrans_app;

-- 5. Initial integrity assertions

DO $$
BEGIN
    IF (SELECT COUNT(*) FROM public.financial_services) <> 14 THEN
        RAISE EXCEPTION 'Expected 14 financial capabilities.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.financial_services WHERE is_active
    ) THEN
        RAISE EXCEPTION 'Initial capabilities must be inactive.';
    END IF;

    IF (SELECT COUNT(*) FROM public.regulatory_profiles) <> 249
       OR EXISTS (
           SELECT 1
           FROM public.regulatory_profiles
           WHERE status <> 'restricted'
              OR NOT is_simulated
       ) THEN
        RAISE EXCEPTION 'Restricted regulatory baseline changed.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.service_eligibility
    ) THEN
        RAISE EXCEPTION 'Unexpected service permissions detected.';
    END IF;

    IF (SELECT COUNT(*) FROM public.countries) <> 249 THEN
        RAISE EXCEPTION 'Country reference baseline changed.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.countries AS c
        CROSS JOIN public.financial_services AS fs
        WHERE public.is_country_service_eligible(c.code, fs.code)
              IS DISTINCT FROM FALSE
    ) THEN
        RAISE EXCEPTION 'Default-deny verification failed.';
    END IF;

    IF public.is_country_service_eligible(
        'ZZ', 'DEPOSIT'
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Unknown country must be denied.';
    END IF;

    IF public.is_country_service_eligible(
        'GB', 'UNKNOWN_SERVICE'
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Unknown service must be denied.';
    END IF;

    IF public.is_country_service_eligible(
        NULL, 'DEPOSIT'
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        'GB', NULL
    ) IS DISTINCT FROM FALSE
    OR public.is_country_service_eligible(
        NULL, NULL
    ) IS DISTINCT FROM FALSE THEN
        RAISE EXCEPTION 'Missing inputs must be denied.';
    END IF;

    IF NOT has_function_privilege(
        'fintrans_app',
        'public.is_country_service_eligible(text,text)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Application execution permission missing.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM pg_proc AS p
        CROSS JOIN LATERAL aclexplode(
            COALESCE(p.proacl, acldefault('f', p.proowner))
        ) AS a
        WHERE p.oid =
            'public.is_country_service_eligible(text,text)'::regprocedure
          AND a.grantee = 0
          AND a.privilege_type = 'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Public execution must be denied.';
    END IF;

    RAISE NOTICE 'PASS: 14 financial capabilities.';
    RAISE NOTICE 'PASS: All capabilities initially inactive.';
    RAISE NOTICE 'PASS: 249 restricted jurisdictions preserved.';
    RAISE NOTICE 'PASS: No service permissions granted.';
    RAISE NOTICE 'PASS: All 3486 country-service combinations denied.';
    RAISE NOTICE 'PASS: Unknown country denied.';
    RAISE NOTICE 'PASS: Unknown service denied.';
    RAISE NOTICE 'PASS: Missing inputs denied.';
    RAISE NOTICE 'PASS: Application execution authorised.';
    RAISE NOTICE 'PASS: Public execution denied.';
END;
$$;

COMMIT;
