-- Migration 019: Mandatory transaction limit consistency.
-- Deploy atomically with migration 018.
-- Academic simulation only.

BEGIN;

SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) OR CURRENT_USER <> 'ayodejiadunbi'
       OR inet_server_port() IS DISTINCT FROM 5433
    THEN
        RAISE EXCEPTION 'Unauthorised migration environment';
    END IF;
END;
$guard$;

LOCK TABLE
    public.transactions,
    public.transaction_limit_consumptions,
    public.historical_transaction_limit_attributions
IN SHARE ROW EXCLUSIVE MODE;

-- Validate the final state of a transaction and its allowance.
CREATE FUNCTION public.validate_transaction_limit_consistency(
    p_transaction_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
    v_transaction public.transactions%ROWTYPE;
    v_consumption public.transaction_limit_consumptions%ROWTYPE;
    v_account_id UUID;
    v_user_id UUID;
    v_service VARCHAR(50);
    v_has_consumption BOOLEAN;
    v_has_history BOOLEAN;
BEGIN
    SELECT *
    INTO v_transaction
    FROM public.transactions
    WHERE id = p_transaction_id;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT *
    INTO v_consumption
    FROM public.transaction_limit_consumptions
    WHERE transaction_id = p_transaction_id;

    v_has_consumption := FOUND;

    SELECT EXISTS (
        SELECT 1
        FROM public.historical_transaction_limit_attributions
        WHERE transaction_id = p_transaction_id
    )
    INTO v_has_history;

    -- Pending and failed transactions cannot consume allowance.
    IF v_transaction.status <> 'completed' THEN
        IF v_has_consumption OR v_has_history THEN
            RAISE EXCEPTION
                'Non-completed transaction cannot consume allowance'
                USING ERRCODE = '23514';
        END IF;

        RETURN;
    END IF;

    -- Reversals neither consume nor replenish allowances.
    IF v_transaction.reversal_of_transaction_id IS NOT NULL THEN
        IF v_has_consumption OR v_has_history THEN
            RAISE EXCEPTION
                'Reversal cannot consume transaction allowance'
                USING ERRCODE = '23514';
        END IF;

        RETURN;
    END IF;

    -- Historical and new consumption records are mutually exclusive.
    IF v_has_history THEN
        IF v_has_consumption THEN
            RAISE EXCEPTION
                'Historical transaction cannot consume allowance twice'
                USING ERRCODE = '23514';
        END IF;

        RETURN;
    END IF;

    IF NOT v_has_consumption THEN
        RAISE EXCEPTION
            'Completed transaction requires allowance consumption'
            USING ERRCODE = '23514';
    END IF;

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
                USING ERRCODE = '23514';
    END CASE;

    SELECT user_id
    INTO STRICT v_user_id
    FROM public.accounts
    WHERE id = v_account_id;

    IF v_consumption.user_id IS DISTINCT FROM v_user_id
       OR v_consumption.service_code IS DISTINCT FROM v_service
       OR v_consumption.currency IS DISTINCT FROM v_transaction.currency
       OR v_consumption.amount IS DISTINCT FROM v_transaction.amount
    THEN
        RAISE EXCEPTION
            'Transaction allowance attribution mismatch'
            USING ERRCODE = '23514';
    END IF;

    IF v_transaction.completed_at IS NULL
       OR NOT isfinite(v_transaction.completed_at)
       OR v_transaction.completed_at < v_consumption.consumed_at
       OR v_transaction.completed_at > clock_timestamp()
       OR (v_transaction.completed_at AT TIME ZONE 'UTC')::DATE
          IS DISTINCT FROM v_consumption.daily_period_start
       OR date_trunc(
           'month',
           v_transaction.completed_at AT TIME ZONE 'UTC'
       )::DATE IS DISTINCT FROM v_consumption.monthly_period_start
    THEN
        RAISE EXCEPTION
            'Transaction completion period does not match allowance'
            USING ERRCODE = '23514';
    END IF;
END;
$function$;

-- Validate transactions when their final state is committed.
CREATE FUNCTION public.check_transaction_limit_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    PERFORM public.validate_transaction_limit_consistency(NEW.id);

    RETURN NEW;
END;
$function$;

CREATE CONSTRAINT TRIGGER enforce_transaction_limit_consistency
AFTER INSERT OR UPDATE
ON public.transactions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.check_transaction_limit_consistency();

-- Independently validate newly inserted consumption records.
CREATE FUNCTION public.check_consumption_transaction_consistency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    PERFORM public.validate_transaction_limit_consistency(
        NEW.transaction_id
    );

    RETURN NEW;
END;
$function$;

CREATE CONSTRAINT TRIGGER enforce_consumption_transaction_consistency
AFTER INSERT
ON public.transaction_limit_consumptions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.check_consumption_transaction_consistency();

-- Prevent mutation of financial attributes after creation.
CREATE FUNCTION public.protect_transaction_identity()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.reference IS DISTINCT FROM OLD.reference
       OR NEW.source_account_id IS DISTINCT FROM OLD.source_account_id
       OR NEW.destination_account_id IS DISTINCT FROM OLD.destination_account_id
       OR NEW.transaction_type IS DISTINCT FROM OLD.transaction_type
       OR NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.reversal_of_transaction_id
          IS DISTINCT FROM OLD.reversal_of_transaction_id
    THEN
        RAISE EXCEPTION 'Transaction identity is immutable'
            USING ERRCODE = '55000';
    END IF;

    IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'Invalid transaction state transition'
            USING ERRCODE = '55000';
    END IF;

    IF NEW.status = 'completed' THEN
        IF NEW.completed_at IS NULL
           OR NOT isfinite(NEW.completed_at)
           OR NEW.completed_at < NEW.created_at
           OR NEW.completed_at > clock_timestamp()
        THEN
            RAISE EXCEPTION 'Invalid transaction completion timestamp'
                USING ERRCODE = '23514';
        END IF;
    ELSIF NEW.completed_at IS NOT NULL THEN
        RAISE EXCEPTION 'Non-completed transaction has completion timestamp'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

CREATE TRIGGER enforce_transaction_identity
BEFORE UPDATE
ON public.transactions
FOR EACH ROW
EXECUTE FUNCTION public.protect_transaction_identity();

-- Restrict application updates to lifecycle fields.
REVOKE UPDATE ON public.transactions
FROM PUBLIC, fintrans_app;

REVOKE UPDATE (
    id,
    reference,
    source_account_id,
    destination_account_id,
    transaction_type,
    amount,
    currency,
    description,
    idempotency_key,
    created_at,
    reversal_of_transaction_id,
    status,
    completed_at
)
ON public.transactions
FROM PUBLIC, fintrans_app;

GRANT UPDATE (status, completed_at)
ON public.transactions
TO fintrans_app;

REVOKE ALL ON FUNCTION
    public.validate_transaction_limit_consistency(UUID),
    public.check_transaction_limit_consistency(),
    public.check_consumption_transaction_consistency(),
    public.protect_transaction_identity()
FROM PUBLIC, fintrans_app;

-- Enforce valid initial transaction states.
CREATE FUNCTION public.validate_initial_transaction_state()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
    IF NEW.status IS DISTINCT FROM 'pending'
       OR NEW.completed_at IS NOT NULL
    THEN
        RAISE EXCEPTION 'New transactions must begin pending'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.created_at IS NULL
       OR NOT isfinite(NEW.created_at)
       OR NEW.created_at > clock_timestamp()
    THEN
        RAISE EXCEPTION 'Invalid transaction creation timestamp'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

CREATE TRIGGER enforce_initial_transaction_state
BEFORE INSERT
ON public.transactions
FOR EACH ROW
EXECUTE FUNCTION public.validate_initial_transaction_state();

REVOKE INSERT ON public.transactions
FROM PUBLIC, fintrans_app;

REVOKE INSERT (
    id,
    reference,
    source_account_id,
    destination_account_id,
    transaction_type,
    amount,
    currency,
    status,
    description,
    idempotency_key,
    created_at,
    completed_at,
    reversal_of_transaction_id
)
ON public.transactions
FROM PUBLIC, fintrans_app;

GRANT INSERT (
    reference,
    source_account_id,
    destination_account_id,
    transaction_type,
    amount,
    currency,
    status,
    description,
    idempotency_key,
    reversal_of_transaction_id
)
ON public.transactions
TO fintrans_app;

REVOKE ALL ON FUNCTION
    public.validate_initial_transaction_state()
FROM PUBLIC, fintrans_app;

-- Application consumption access remains disabled.

DO $verify$
DECLARE
    v_transaction_id UUID;
BEGIN
    FOR v_transaction_id IN
        SELECT id FROM public.transactions
    LOOP
        PERFORM public.validate_transaction_limit_consistency(
            v_transaction_id
        );
    END LOOP;

    RAISE NOTICE 'PASS: 01. Existing transaction consistency verified';

    IF (
        SELECT COUNT(*)
        FROM pg_trigger
        WHERE tgname IN (
            'enforce_transaction_limit_consistency',
            'enforce_consumption_transaction_consistency'
        )
          AND tgdeferrable
          AND tginitdeferred
          AND tgenabled = 'O'
    ) <> 2 THEN
        RAISE EXCEPTION 'Deferred consistency triggers missing';
    END IF;

    RAISE NOTICE 'PASS: 02. Deferred consistency enforcement enabled';

    IF has_table_privilege(
        'fintrans_app', 'public.transactions', 'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Broad transaction UPDATE privilege retained';
    END IF;

    RAISE NOTICE 'PASS: 03. Broad transaction updates revoked';

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'transactions'
          AND column_name NOT IN ('status', 'completed_at')
          AND has_column_privilege(
              'fintrans_app',
              'public.transactions',
              column_name,
              'UPDATE'
          )
    ) THEN
        RAISE EXCEPTION 'Protected transaction column remains writable';
    END IF;

    RAISE NOTICE 'PASS: 04. Financial attributes protected';

    IF NOT has_column_privilege(
        'fintrans_app', 'public.transactions', 'status', 'UPDATE'
    ) OR NOT has_column_privilege(
        'fintrans_app', 'public.transactions', 'completed_at', 'UPDATE'
    ) THEN
        RAISE EXCEPTION 'Required lifecycle privileges missing';
    END IF;

    RAISE NOTICE 'PASS: 05. Lifecycle updates preserved';

    IF has_function_privilege(
        'fintrans_app',
        'public.consume_transaction_limit(uuid)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Premature application access';
    END IF;

    RAISE NOTICE 'PASS: 06. Premature application access prevented';

    IF (
        SELECT COUNT(*)
        FROM public.currencies
        WHERE is_active
    ) <> 24 THEN
        RAISE EXCEPTION 'Currency baseline changed';
    END IF;

    RAISE NOTICE 'PASS: 07. All 24 currencies preserved';
    IF has_table_privilege(
        'fintrans_app', 'public.transactions', 'INSERT'
    ) THEN
        RAISE EXCEPTION 'Broad INSERT privilege retained';
    END IF;

    RAISE NOTICE 'PASS: 08. Broad transaction INSERT revoked';

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'transactions'
          AND column_name IN (
              'id', 'created_at', 'completed_at'
          )
          AND has_column_privilege(
              'fintrans_app',
              'public.transactions',
              column_name,
              'INSERT'
          )
    ) THEN
        RAISE EXCEPTION 'Protected INSERT column remains writable';
    END IF;

    RAISE NOTICE 'PASS: 09. Generated fields protected';

    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'transactions'
          AND column_name NOT IN (
              'id', 'created_at', 'completed_at'
          )
          AND NOT has_column_privilege(
              'fintrans_app',
              'public.transactions',
              column_name,
              'INSERT'
          )
    ) THEN
        RAISE EXCEPTION 'Required INSERT privilege missing';
    END IF;

    RAISE NOTICE 'PASS: 10. Required INSERT privileges preserved';

    IF NOT EXISTS (
        SELECT 1
        FROM pg_trigger
        WHERE tgrelid = 'public.transactions'::regclass
          AND tgname = 'enforce_initial_transaction_state'
          AND tgenabled = 'O'
    ) THEN
        RAISE EXCEPTION 'Initial state trigger missing';
    END IF;

    RAISE NOTICE 'PASS: 11. Initial state enforcement enabled';

    IF has_function_privilege(
        'fintrans_app',
        'public.validate_initial_transaction_state()',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION 'Unexpected trigger function access';
    END IF;

    RAISE NOTICE 'PASS: 12. Trigger function access restricted';

    RAISE NOTICE 'SUCCESS: TRANSACTION LIMIT CONSISTENCY CREATED';
END;
$verify$;

COMMIT;
