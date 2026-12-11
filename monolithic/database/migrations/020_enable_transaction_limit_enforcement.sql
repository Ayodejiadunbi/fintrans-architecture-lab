\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $guard$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_007_replay_test'
    ) OR current_user <> pg_get_userbyid((
        SELECT relowner FROM pg_class WHERE oid = 'public.transactions'::regclass
    )) THEN
        RAISE EXCEPTION 'Unauthorised migration environment';
    END IF;
END;
$guard$;

-- Only this operation may complete a transaction for the application role.
-- It derives all balance changes from the immutable transaction row.
CREATE FUNCTION public.settle_financial_transaction(
    p_transaction_id UUID,
    p_actor_id UUID
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $settle$
DECLARE
    v_transaction public.transactions%ROWTYPE;
    v_debit public.accounts%ROWTYPE;
    v_credit public.accounts%ROWTYPE;
BEGIN
    SELECT * INTO STRICT v_transaction
    FROM public.transactions
    WHERE id = p_transaction_id;

    IF v_transaction.reversal_of_transaction_id IS NOT NULL THEN
        PERFORM 1 FROM public.lock_active_administrator(p_actor_id);
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Administrator privileges required' USING ERRCODE = 'FT001';
        END IF;
    END IF;

    -- Match the application's account-first, UUID-ordered locking.
    PERFORM 1 FROM public.accounts
    WHERE id IN (v_transaction.source_account_id, v_transaction.destination_account_id)
    ORDER BY id
    FOR UPDATE;

    SELECT * INTO STRICT v_transaction
    FROM public.transactions
    WHERE id = p_transaction_id
    FOR UPDATE;

    IF v_transaction.status <> 'pending' THEN
        RAISE EXCEPTION 'Transaction is not pending' USING ERRCODE = '55000';
    END IF;

    IF v_transaction.source_account_id IS NOT NULL THEN
        SELECT * INTO STRICT v_debit FROM public.accounts
        WHERE id = v_transaction.source_account_id;
        IF NOT v_debit.is_active OR v_debit.currency <> v_transaction.currency THEN
            RAISE EXCEPTION 'Source account is ineligible' USING ERRCODE = 'FT001';
        END IF;
    END IF;

    IF v_transaction.destination_account_id IS NOT NULL THEN
        SELECT * INTO STRICT v_credit FROM public.accounts
        WHERE id = v_transaction.destination_account_id;
        IF NOT v_credit.is_active OR v_credit.currency <> v_transaction.currency THEN
            RAISE EXCEPTION 'Destination account is ineligible' USING ERRCODE = 'FT001';
        END IF;
    END IF;

    IF v_transaction.reversal_of_transaction_id IS NULL THEN
        IF COALESCE(v_debit.user_id, v_credit.user_id) IS DISTINCT FROM p_actor_id
           OR p_actor_id IS NULL THEN
            RAISE EXCEPTION 'Transaction ownership denied' USING ERRCODE = 'FT001';
        END IF;

        BEGIN
            PERFORM public.consume_transaction_limit(v_transaction.id);
        EXCEPTION
            WHEN insufficient_privilege THEN
                RAISE EXCEPTION 'Transaction is not permitted by regulatory policy'
                    USING ERRCODE = 'FT001';
            WHEN check_violation THEN
                IF SQLERRM IN (
                    'Single transaction limit exceeded',
                    'daily transaction limit exceeded',
                    'monthly transaction limit exceeded'
                ) THEN
                    RAISE EXCEPTION 'Transaction limit exceeded' USING ERRCODE = 'FT002';
                END IF;
                RAISE;
        END;
    END IF;

    IF v_debit.id IS NOT NULL THEN
        UPDATE public.accounts
        SET balance = balance - v_transaction.amount,
            updated_at = clock_timestamp()
        WHERE id = v_debit.id AND balance >= v_transaction.amount;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Insufficient funds' USING ERRCODE = 'FT003';
        END IF;
    END IF;

    IF v_credit.id IS NOT NULL THEN
        UPDATE public.accounts
        SET balance = balance + v_transaction.amount,
            updated_at = clock_timestamp()
        WHERE id = v_credit.id;
    END IF;

    UPDATE public.transactions
    SET status = 'completed',
        completed_at = clock_timestamp()
    WHERE id = v_transaction.id
    RETURNING * INTO STRICT v_transaction;

    RETURN v_transaction;
END;
$settle$;

REVOKE ALL ON FUNCTION public.settle_financial_transaction(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_financial_transaction(UUID, UUID) TO fintrans_app;

REVOKE UPDATE (status, completed_at) ON public.transactions FROM PUBLIC, fintrans_app;
REVOKE UPDATE (balance) ON public.accounts FROM PUBLIC, fintrans_app;
-- Keep UPDATE (updated_at) so the existing SELECT FOR UPDATE calls can lock accounts.
REVOKE INSERT ON public.accounts FROM PUBLIC, fintrans_app;
REVOKE INSERT (balance) ON public.accounts FROM PUBLIC, fintrans_app;
GRANT INSERT (user_id, account_number, account_type, currency) ON public.accounts TO fintrans_app;

COMMIT;
