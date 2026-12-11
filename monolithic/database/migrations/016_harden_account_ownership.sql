\set ON_ERROR_STOP on

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';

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
           WHERE oid = 'public.accounts'::regclass
       )
    THEN
        RAISE EXCEPTION 'Database owner required'
            USING ERRCODE = '42501';
    END IF;
END;
$guard$;

LOCK TABLE public.accounts
IN SHARE ROW EXCLUSIVE MODE;

-- Protect permanent account identity and ownership.

CREATE FUNCTION public.protect_account_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.account_number IS DISTINCT FROM OLD.account_number
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION
            'Account identity and ownership are immutable'
            USING ERRCODE = '55000';
    END IF;

    RETURN NEW;
END;
$function$;

CREATE TRIGGER enforce_account_identity_immutability
BEFORE UPDATE ON public.accounts
FOR EACH ROW
EXECUTE FUNCTION public.protect_account_identity();

-- Restrict application updates to required financial columns.

REVOKE UPDATE ON public.accounts
FROM PUBLIC, fintrans_app;

REVOKE UPDATE (
    id,
    user_id,
    account_number,
    account_type,
    currency,
    is_active,
    created_at,
    balance,
    updated_at
)
ON public.accounts
FROM PUBLIC, fintrans_app;

GRANT UPDATE (balance, updated_at)
ON public.accounts
TO fintrans_app;

REVOKE ALL
ON FUNCTION public.protect_account_identity()
FROM PUBLIC, fintrans_app;

DO $verify$
DECLARE
    protected_column TEXT;
BEGIN
    IF has_table_privilege(
        'fintrans_app',
        'public.accounts',
        'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Broad UPDATE privilege remains';
    END IF;

    RAISE NOTICE 'PASS: 01. Broad account UPDATE revoked';

    FOREACH protected_column IN ARRAY ARRAY[
        'id',
        'user_id',
        'account_number',
        'account_type',
        'currency',
        'is_active',
        'created_at'
    ]
    LOOP
        IF has_column_privilege(
            'fintrans_app',
            'public.accounts',
            protected_column,
            'UPDATE'
        ) THEN
            RAISE EXCEPTION
                'Protected column remains writable: %',
                protected_column;
        END IF;
    END LOOP;

    RAISE NOTICE 'PASS: 02. Seven protected columns secured';

    IF NOT has_column_privilege(
        'fintrans_app',
        'public.accounts',
        'balance',
        'UPDATE'
    ) OR NOT has_column_privilege(
        'fintrans_app',
        'public.accounts',
        'updated_at',
        'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Required financial privileges missing';
    END IF;

    RAISE NOTICE 'PASS: 03. Financial UPDATE privileges preserved';

    IF NOT has_table_privilege(
        'fintrans_app',
        'public.accounts',
        'SELECT'
    ) OR NOT has_table_privilege(
        'fintrans_app',
        'public.accounts',
        'INSERT'
    ) THEN
        RAISE EXCEPTION 'Required account privileges missing';
    END IF;

    RAISE NOTICE 'PASS: 04. Account SELECT and INSERT preserved';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid = 'public.accounts'::regclass
          AND tgname = 'enforce_account_identity_immutability'
          AND tgenabled = 'O'
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'Account identity trigger missing';
    END IF;

    RAISE NOTICE 'PASS: 05. Account identity protection enabled';

    IF has_function_privilege(
        'fintrans_app',
        'public.protect_account_identity()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Unexpected function privilege';
    END IF;

    RAISE NOTICE 'PASS: 06. Function execution restricted';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 07. All 24 currencies preserved';

    RAISE NOTICE
        'SUCCESS: ALL 7 ACCOUNT OWNERSHIP CHECKS PASSED';
END;
$verify$;

COMMIT;
