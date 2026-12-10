-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Country Reference Integrity Verification
-- PURPOSE: Verify country data, relationships and security.
-- ============================================================

\set ON_ERROR_STOP on
\pset pager off

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

SET LOCAL search_path = pg_catalog, public, pg_temp;

DO $$
DECLARE
    v_checksum TEXT;
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) THEN
        RAISE EXCEPTION
            'Country verification requires an authorised test database.';
    END IF;

    -- ASSERTION 1: Country record count.

    IF (SELECT COUNT(*) FROM public.countries) <> 249 THEN
        RAISE EXCEPTION 'Incorrect country record count.';
    END IF;

    RAISE NOTICE 'PASSED 1/8: All 249 country records exist.';

    -- ASSERTION 2: Country identifiers and reference validity.

    IF EXISTS (
        SELECT 1
        FROM public.countries
        WHERE code IS NULL
           OR code !~ '^[A-Z]{2}$'
           OR alpha3_code IS NULL
           OR alpha3_code !~ '^[A-Z]{3}$'
           OR numeric_code IS NULL
           OR numeric_code !~ '^[0-9]{3}$'
           OR name IS NULL
           OR length(btrim(name)) = 0
           OR is_active IS DISTINCT FROM TRUE
    )
    OR (
        SELECT COUNT(DISTINCT code)
        FROM public.countries
    ) <> 249
    OR (
        SELECT COUNT(DISTINCT alpha3_code)
        FROM public.countries
    ) <> 249
    OR (
        SELECT COUNT(DISTINCT numeric_code)
        FROM public.countries
    ) <> 249 THEN
        RAISE EXCEPTION 'Invalid country reference identifiers.';
    END IF;

    RAISE NOTICE 'PASSED 2/8: Country identifiers are valid and unique.';

    -- ASSERTION 3: Approved country dataset checksum.

    SELECT md5(
        string_agg(
            concat_ws('|',
                code,
                alpha3_code,
                numeric_code,
                name,
                is_active
            ),
            E'\n' ORDER BY code
        )
    )
    INTO v_checksum
    FROM public.countries;

    IF v_checksum IS DISTINCT FROM
        '3e8afe76bdf98f18da3858c54ad336cc'
    THEN
        RAISE EXCEPTION 'Country dataset checksum mismatch.';
    END IF;

    RAISE NOTICE 'PASSED 3/8: Country dataset checksum verified.';

    -- ASSERTION 4: Country-currency relationship integrity.

    IF (
        SELECT COUNT(*)
        FROM public.country_currencies
    ) <> 103
    OR EXISTS (
        SELECT 1
        FROM public.country_currencies cc
        LEFT JOIN public.countries c
            ON c.code = cc.country_code
        LEFT JOIN public.currencies cu
            ON cu.code = cc.currency_code
        WHERE c.code IS NULL
           OR cu.code IS NULL
    ) THEN
        RAISE EXCEPTION 'Invalid country-currency relationships.';
    END IF;

    RAISE NOTICE 'PASSED 4/8: All 103 relationships verified.';

    -- ASSERTION 5: Approved relationship dataset checksum.

    SELECT md5(
        string_agg(
            concat_ws('|', country_code, currency_code),
            E'\n' ORDER BY country_code, currency_code
        )
    )
    INTO v_checksum
    FROM public.country_currencies;

    IF v_checksum IS DISTINCT FROM
        '17fc4bbb951c02ca06f26c71580fe3f9'
    THEN
        RAISE EXCEPTION 'Country-currency checksum mismatch.';
    END IF;

    RAISE NOTICE 'PASSED 5/8: Relationship checksum verified.';

    -- ASSERTION 6: Supported currency preservation.

    IF (SELECT COUNT(*) FROM public.currencies) <> 24
    OR (
        SELECT COUNT(DISTINCT currency_code)
        FROM public.country_currencies
    ) <> 24
    OR EXISTS (
        SELECT 1
        FROM public.currencies
        WHERE is_active IS DISTINCT FROM TRUE
           OR decimal_places IS DISTINCT FROM
                CASE
                    WHEN code IN (
                        'JPY', 'RWF', 'UGX', 'XAF', 'XOF'
                    ) THEN 0
                    ELSE 2
                END
    ) THEN
        RAISE EXCEPTION 'Supported currency integrity violation.';
    END IF;

    RAISE NOTICE 'PASSED 6/8: All 24 currencies preserved.';

    -- ASSERTION 7: Application read permissions.

    IF NOT has_table_privilege(
        'fintrans_app', 'public.countries', 'SELECT'
    )
    OR NOT has_table_privilege(
        'fintrans_app', 'public.country_currencies', 'SELECT'
    ) THEN
        RAISE EXCEPTION 'Application reference read access missing.';
    END IF;

    RAISE NOTICE 'PASSED 7/8: Application read access verified.';

    -- ASSERTION 8: Application modification restrictions.

    IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.countries',
            'public.country_currencies'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
            'REFERENCES', 'TRIGGER', 'MAINTAIN'
        ]) AS p(privilege_name)
        WHERE has_table_privilege(
            'fintrans_app',
            t.table_name,
            p.privilege_name
        )
    )
    OR EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
            'public.countries',
            'public.country_currencies'
        ]) AS t(table_name)
        CROSS JOIN unnest(ARRAY[
            'INSERT', 'UPDATE', 'REFERENCES'
        ]) AS p(privilege_name)
        WHERE has_any_column_privilege(
            'fintrans_app',
            t.table_name,
            p.privilege_name
        )
    ) THEN
        RAISE EXCEPTION 'Unauthorised application modification privileges.';
    END IF;

    RAISE NOTICE 'PASSED 8/8: Application modification restrictions verified.';

END;
$$;

COMMIT;

\echo 'COUNTRY REFERENCE VERIFICATION: 8 OF 8 PASSED'
