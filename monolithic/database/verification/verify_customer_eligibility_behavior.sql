\set ON_ERROR_STOP on
\pset pager off

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;

-- 1. Authorised test environment

DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unauthorised test database.';
    END IF;

    IF CURRENT_USER = 'fintrans_app'
       OR CURRENT_USER <> (
           SELECT pg_get_userbyid(relowner)
           FROM pg_class
           WHERE oid = 'public.ledger_accounts'::regclass
       ) THEN
        RAISE EXCEPTION 'Unauthorised test execution role.';
    END IF;
END;
$$;

LOCK TABLE
    public.users,
    public.customer_regulatory_profiles,
    public.customer_verification_history,
    public.countries,
    public.regulatory_profiles,
    public.financial_services,
    public.service_eligibility
IN SHARE ROW EXCLUSIVE MODE;

-- 2. Verify initial baseline

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE kyc_status <> 'pending'
           OR aml_status <> 'pending'
           OR risk_level <> 'unassessed'
           OR is_simulated IS DISTINCT FROM TRUE
    ) OR EXISTS (
        SELECT 1 FROM public.service_eligibility
    ) OR EXISTS (
        SELECT 1 FROM public.financial_services
        WHERE is_active
    ) OR EXISTS (
        SELECT 1 FROM public.regulatory_profiles
        WHERE status <> 'restricted'
           OR is_simulated IS DISTINCT FROM TRUE
    ) OR EXISTS (
        SELECT 1 FROM public.customer_verification_history
    ) OR EXISTS (
        SELECT 1 FROM public.countries
        WHERE NOT is_active
    ) THEN
        RAISE EXCEPTION 'Unexpected regulatory test baseline.';
    END IF;
END;
$$;

-- 3. Reusable eligibility assertion

CREATE FUNCTION pg_temp.assert_customer_eligibility(
    p_test TEXT,
    p_user_id UUID,
    p_service_code TEXT,
    p_expected BOOLEAN
)
RETURNS VOID
LANGUAGE plpgsql
AS $function$
DECLARE
    v_actual BOOLEAN;
BEGIN
    v_actual := public.is_customer_service_eligible(
        p_user_id,
        p_service_code
    );

    IF v_actual IS DISTINCT FROM p_expected THEN
        RAISE EXCEPTION
            'FAIL: %. Expected %, received %.',
            p_test, p_expected, v_actual;
    END IF;

    RAISE NOTICE 'PASS: %', p_test;
END;
$function$;

-- 4. Synthetic customer fixture

INSERT INTO public.users (
    id, full_name, email, password_hash
)
VALUES (
    'f0120000-0000-4000-8000-000000000001',
    'Synthetic Eligibility Customer',
    'eligibility-' || gen_random_uuid() || '@example.invalid',
    'SYNTHETIC-NON-LOGIN-FIXTURE'
);

-- 5. Behavioural scenarios

DO $$
DECLARE
    v_user UUID :=
        'f0120000-0000-4000-8000-000000000001';
BEGIN
    PERFORM pg_temp.assert_customer_eligibility(
        '01. Pending customer denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.regulatory_profiles
    SET status = 'permitted',
        effective_from = now() - INTERVAL '1 day',
        effective_until = NULL
    WHERE country_code = 'GB';

    UPDATE public.financial_services
    SET is_active = TRUE
    WHERE code = 'DEPOSIT';

    INSERT INTO public.service_eligibility (
        country_code,
        service_code,
        is_allowed,
        policy_reference,
        effective_from
    )
    VALUES (
        'GB', 'DEPOSIT', TRUE,
        'SYNTHETIC-CUSTOMER-ELIGIBILITY-TEST',
        now() - INTERVAL '1 day'
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '02. Country permission alone insufficient',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET residence_country_code = 'GB',
        nationality_country_code = 'NG',
        kyc_status = 'verified',
        kyc_verified_at = now() - INTERVAL '1 day',
        kyc_expires_at = now() + INTERVAL '365 days',
        aml_status = 'cleared',
        aml_screened_at = now() - INTERVAL '1 day',
        risk_level = 'low'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '03. Verified low-risk customer allowed',
        v_user, 'DEPOSIT', TRUE
    );

    UPDATE public.customer_regulatory_profiles
    SET risk_level = 'medium'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '04. Verified medium-risk customer allowed',
        v_user, 'DEPOSIT', TRUE
    );

    UPDATE public.customer_regulatory_profiles
    SET risk_level = 'high'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '05. High-risk customer denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET risk_level = 'prohibited'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '06. Prohibited-risk customer denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET risk_level = 'unassessed'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '07. Unassessed customer denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET risk_level = 'low',
        kyc_status = 'pending'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '08. Pending KYC denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET kyc_status = 'rejected'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '09. Rejected KYC denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET kyc_status = 'verified',
        kyc_verified_at = now() - INTERVAL '365 days',
        kyc_expires_at = now() - INTERVAL '1 day'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '10. Expired KYC denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET kyc_verified_at = now() + INTERVAL '1 day',
        kyc_expires_at = now() + INTERVAL '365 days'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '11. Future KYC verification denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET kyc_verified_at = now() - INTERVAL '1 day',
        aml_status = 'pending'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '12. Pending AML denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET aml_status = 'flagged'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '13. Flagged AML denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET aml_status = 'blocked'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '14. Blocked AML denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET aml_status = 'cleared',
        aml_screened_at = now() - INTERVAL '2161 hours'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '15. Expired AML screening denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET aml_screened_at = now() + INTERVAL '1 day'
    WHERE user_id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '16. Future AML screening denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.customer_regulatory_profiles
    SET aml_screened_at = now() - INTERVAL '1 day'
    WHERE user_id = v_user;

    UPDATE public.users
    SET is_active = FALSE
    WHERE id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '17. Inactive customer denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.users
    SET is_active = TRUE,
        role = 'admin'
    WHERE id = v_user;

    PERFORM pg_temp.assert_customer_eligibility(
        '18. Administrator denied',
        v_user, 'DEPOSIT', FALSE
    );

    -- 33. Promotion must invalidate previous compliance.
    IF NOT EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE user_id = v_user
          AND kyc_status = 'pending'
          AND aml_status = 'pending'
          AND risk_level = 'unassessed'
    ) THEN
        RAISE EXCEPTION
            'FAIL: 33. Promotion did not reset compliance.';
    END IF;

    RAISE NOTICE
        'PASS: 33. Promotion resets compliance status.';

    -- 34. Previous verification timestamps must be cleared.
    IF NOT EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE user_id = v_user
          AND kyc_verified_at IS NULL
          AND kyc_expires_at IS NULL
          AND aml_screened_at IS NULL
    ) THEN
        RAISE EXCEPTION
            'FAIL: 34. Verification timestamps retained.';
    END IF;

    RAISE NOTICE
        'PASS: 34. Promotion clears verification timestamps.';

    -- 35. Verify exact compliance transition history.
    IF (
        SELECT COUNT(*)
        FROM public.customer_verification_history
        WHERE user_id = v_user
    ) <> 3 OR (
        SELECT COUNT(*)
        FROM public.customer_verification_history
        WHERE user_id = v_user
          AND decision_reference =
              'SIMULATED-ROLE-TRANSITION:customer:admin'
          AND is_simulated = TRUE
          AND decided_by = SESSION_USER
          AND (
              (
                  verification_type = 'KYC'
                  AND previous_status = 'verified'
                  AND new_status = 'pending'
              )
              OR (
                  verification_type = 'AML'
                  AND previous_status = 'cleared'
                  AND new_status = 'pending'
              )
              OR (
                  verification_type = 'RISK'
                  AND previous_status = 'low'
                  AND new_status = 'unassessed'
              )
          )
    ) <> 3 OR (
        SELECT COUNT(DISTINCT verification_type)
        FROM public.customer_verification_history
        WHERE user_id = v_user
    ) <> 3 THEN
        RAISE EXCEPTION
            'FAIL: 35. Incorrect role transition history.';
    END IF;

    RAISE NOTICE
        'PASS: 35. Promotion creates exact compliance history.';

    UPDATE public.users
    SET role = 'customer'
    WHERE id = v_user;

    -- 36. Demotion must not restore previous eligibility.
    PERFORM pg_temp.assert_customer_eligibility(
        '36. Demoted customer remains ineligible',
        v_user, 'DEPOSIT', FALSE
    );

    -- 37. Demotion must preserve the invalidated profile.
    IF NOT EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE user_id = v_user
          AND kyc_status = 'pending'
          AND aml_status = 'pending'
          AND risk_level = 'unassessed'
          AND kyc_verified_at IS NULL
          AND kyc_expires_at IS NULL
          AND aml_screened_at IS NULL
    ) THEN
        RAISE EXCEPTION
            'FAIL: 37. Demotion restored invalid compliance.';
    END IF;

    RAISE NOTICE
        'PASS: 37. Demotion preserves reset compliance.';

    -- 38. No duplicate history for unchanged statuses.
    IF (
        SELECT COUNT(*)
        FROM public.customer_verification_history
        WHERE user_id = v_user
    ) <> 3 OR (
        SELECT COUNT(*)
        FROM public.customer_verification_history
        WHERE user_id = v_user
          AND decision_reference =
              'SIMULATED-ROLE-TRANSITION:customer:admin'
          AND is_simulated = TRUE
          AND decided_by = SESSION_USER
          AND (
              (
                  verification_type = 'KYC'
                  AND previous_status = 'verified'
                  AND new_status = 'pending'
              )
              OR (
                  verification_type = 'AML'
                  AND previous_status = 'cleared'
                  AND new_status = 'pending'
              )
              OR (
                  verification_type = 'RISK'
                  AND previous_status = 'low'
                  AND new_status = 'unassessed'
              )
          )
    ) <> 3 OR (
        SELECT COUNT(DISTINCT verification_type)
        FROM public.customer_verification_history
        WHERE user_id = v_user
    ) <> 3 THEN
        RAISE EXCEPTION
            'FAIL: 38. Compliance history changed unexpectedly.';
    END IF;

    RAISE NOTICE
        'PASS: 38. Demotion preserves compliance history.';

    -- 39. Country information must remain intact.
    IF NOT EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE user_id = v_user
          AND residence_country_code = 'GB'
          AND nationality_country_code = 'NG'
          AND is_simulated = TRUE
    ) THEN
        RAISE EXCEPTION
            'FAIL: 39. Customer country information lost.';
    END IF;

    RAISE NOTICE
        'PASS: 39. Customer country information preserved.';

    -- Synthetic re-verification for subsequent test scenarios.
    UPDATE public.customer_regulatory_profiles
    SET kyc_status = 'verified',
        kyc_verified_at = now() - INTERVAL '1 day',
        kyc_expires_at = now() + INTERVAL '365 days',
        aml_status = 'cleared',
        aml_screened_at = now() - INTERVAL '1 day',
        risk_level = 'low'
    WHERE user_id = v_user;

    -- 40. Eligibility requires fresh compliance verification.
    PERFORM pg_temp.assert_customer_eligibility(
        '40. Fresh compliance verification restores eligibility',
        v_user, 'DEPOSIT', TRUE
    );

    -- Continue the original independent country tests.
    UPDATE public.countries
    SET is_active = FALSE
    WHERE code = 'GB';

    PERFORM pg_temp.assert_customer_eligibility(
        '19. Inactive residence country denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.countries
    SET is_active = TRUE
    WHERE code = 'GB';

    UPDATE public.countries
    SET is_active = FALSE
    WHERE code = 'NG';

    PERFORM pg_temp.assert_customer_eligibility(
        '20. Inactive nationality country denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.countries
    SET is_active = TRUE
    WHERE code = 'NG';

    UPDATE public.regulatory_profiles
    SET status = 'suspended'
    WHERE country_code = 'GB';

    PERFORM pg_temp.assert_customer_eligibility(
        '21. Suspended country policy denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.regulatory_profiles
    SET status = 'permitted'
    WHERE country_code = 'GB';

    UPDATE public.financial_services
    SET is_active = FALSE
    WHERE code = 'DEPOSIT';

    PERFORM pg_temp.assert_customer_eligibility(
        '22. Inactive service denied',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.financial_services
    SET is_active = TRUE
    WHERE code = 'DEPOSIT';

    UPDATE public.service_eligibility
    SET is_allowed = FALSE
    WHERE country_code = 'GB'
      AND service_code = 'DEPOSIT';

    PERFORM pg_temp.assert_customer_eligibility(
        '23. Explicit service prohibition enforced',
        v_user, 'DEPOSIT', FALSE
    );

    UPDATE public.service_eligibility
    SET is_allowed = TRUE
    WHERE country_code = 'GB'
      AND service_code = 'DEPOSIT';

    PERFORM pg_temp.assert_customer_eligibility(
        '24. Unknown customer denied',
        'f0120000-0000-4000-8000-000000000099',
        'DEPOSIT', FALSE
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '25. Unknown service denied',
        v_user, 'UNKNOWN_SERVICE', FALSE
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '26. NULL customer denied',
        NULL, 'DEPOSIT', FALSE
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '27. NULL service denied',
        v_user, NULL, FALSE
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '28. Empty service denied',
        v_user, '', FALSE
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '29. Unpermitted service denied',
        v_user, 'WITHDRAWAL', FALSE
    );

    PERFORM pg_temp.assert_customer_eligibility(
        '30. Restored valid compliance allowed',
        v_user, 'DEPOSIT', TRUE
    );
END;
$$;

-- 6. Application execution restriction

SET LOCAL ROLE fintrans_app;

DO $$
BEGIN
    IF current_user <> 'fintrans_app' THEN
        RAISE EXCEPTION 'Application role not active.';
    END IF;

    BEGIN
        PERFORM public.is_customer_service_eligible(
            'f0120000-0000-4000-8000-000000000001',
            'DEPOSIT'
        );

        RAISE EXCEPTION
            'Unauthorised eligibility execution succeeded.';
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE
                'PASS: 31. Application execution denied.';
    END;
END;
$$;

RESET ROLE;

ROLLBACK;

-- 7. Verify restored baseline

BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.users
        WHERE id =
            'f0120000-0000-4000-8000-000000000001'
    ) OR EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles
        WHERE user_id =
            'f0120000-0000-4000-8000-000000000001'
           OR kyc_status <> 'pending'
           OR aml_status <> 'pending'
           OR risk_level <> 'unassessed'
           OR is_simulated IS DISTINCT FROM TRUE
    ) OR EXISTS (
        SELECT 1 FROM public.service_eligibility
    ) OR EXISTS (
        SELECT 1 FROM public.financial_services
        WHERE is_active
    ) OR EXISTS (
        SELECT 1 FROM public.regulatory_profiles
        WHERE status <> 'restricted'
           OR is_simulated IS DISTINCT FROM TRUE
    ) OR EXISTS (
        SELECT 1 FROM public.countries
        WHERE NOT is_active
    ) OR EXISTS (
        SELECT 1 FROM public.customer_verification_history
    ) OR EXISTS (
        SELECT 1
        FROM public.customer_regulatory_profiles AS crp
        CROSS JOIN public.financial_services AS fs
        WHERE public.is_customer_service_eligible(
            crp.user_id, fs.code
        )
    ) OR (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'Regulatory baseline restoration failed.';
    END IF;

    RAISE NOTICE
        'PASS: 32. Regulatory baseline restored.';
END;
$$;

COMMIT;

\echo 'SUCCESS: ALL 40 CUSTOMER ELIGIBILITY CHECKS PASSED.'
