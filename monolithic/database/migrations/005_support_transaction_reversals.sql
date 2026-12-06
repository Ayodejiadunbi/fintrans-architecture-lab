-- Stop migration execution if any statement fails.
\set ON_ERROR_STOP on

-- Execute all schema changes within one atomic transaction.
BEGIN;

-- Restrict migration execution to approved testing databases.
DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_migration_007_replay_test',
        'fintrans_integration_test',
        'fintrans_rollback_test'
    ) THEN
        RAISE EXCEPTION 'Unsafe database: migration aborted';
    END IF;
END;
$$;

-- Add a nullable reference to the original financial transaction.
-- Ordinary transactions will retain a NULL value.
ALTER TABLE public.transactions
ADD COLUMN reversal_of_transaction_id UUID;

-- Ensure every reversal references an existing transaction.
ALTER TABLE public.transactions
ADD CONSTRAINT fk_transaction_reversal
FOREIGN KEY (reversal_of_transaction_id)
REFERENCES public.transactions(id)
ON DELETE RESTRICT;

-- Prevent a transaction from reversing itself.
ALTER TABLE public.transactions
ADD CONSTRAINT prevent_self_reversal
CHECK (reversal_of_transaction_id IS DISTINCT FROM id);

-- Prevent multiple pending or completed reversals
-- from referencing the same original transaction.
CREATE UNIQUE INDEX idx_unique_transaction_reversal
ON public.transactions (reversal_of_transaction_id)
WHERE reversal_of_transaction_id IS NOT NULL
AND status IN ('pending', 'completed');

-- Document the purpose of the new database column.
COMMENT ON COLUMN public.transactions.reversal_of_transaction_id
IS 'References the original transaction being financially reversed.';

-- Save the database schema changes.

-- Validate the relationship between a reversal and its original transaction.
CREATE FUNCTION public.validate_transaction_reversal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
    -- Store the original financial transaction.
    v_original public.transactions%ROWTYPE;

BEGIN
    -- Prevent modification of an existing reversal reference.
    IF TG_OP = 'UPDATE' THEN
        IF NEW.reversal_of_transaction_id
           IS DISTINCT FROM OLD.reversal_of_transaction_id THEN
            RAISE EXCEPTION 'Reversal reference is immutable'
                USING ERRCODE = '55000';
        END IF;
    END IF;

    -- Ordinary transactions do not require reversal validation.
    IF NEW.reversal_of_transaction_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- Retrieve the original transaction.
    SELECT *
    INTO v_original
    FROM public.transactions
    WHERE id = NEW.reversal_of_transaction_id;

    -- Require an existing completed original transaction.
    IF NOT FOUND OR v_original.status <> 'completed' THEN
        RAISE EXCEPTION 'Reversal requires a completed original transaction'
            USING ERRCODE = '23514';
    END IF;

    -- Prevent reversals of previous reversals.
    IF v_original.reversal_of_transaction_id IS NOT NULL THEN
        RAISE EXCEPTION 'A reversal cannot itself be reversed'
            USING ERRCODE = '23514';
    END IF;

    -- Require identical amounts and currencies.
    IF NEW.amount IS DISTINCT FROM v_original.amount
       OR NEW.currency IS DISTINCT FROM v_original.currency THEN
        RAISE EXCEPTION 'Reversal amount and currency must match the original'
            USING ERRCODE = '23514';
    END IF;

    -- Require the opposite financial transaction type.
    IF NEW.transaction_type IS DISTINCT FROM
        (CASE v_original.transaction_type
            WHEN 'deposit' THEN 'withdrawal'
            WHEN 'withdrawal' THEN 'deposit'
            WHEN 'transfer' THEN 'transfer'
        END)
    THEN
        RAISE EXCEPTION 'Invalid reversal transaction type'
            USING ERRCODE = '23514';
    END IF;

    -- Require the original account direction to be reversed.
    -- IS DISTINCT FROM safely compares values containing NULL.
    IF NEW.source_account_id
       IS DISTINCT FROM v_original.destination_account_id
       OR NEW.destination_account_id
       IS DISTINCT FROM v_original.source_account_id THEN
        RAISE EXCEPTION 'Invalid reversal account direction'
            USING ERRCODE = '23514';
    END IF;

    -- Permit the validated financial transaction.
    RETURN NEW;
END;
$$;

-- Restrict direct function execution.
REVOKE ALL ON FUNCTION public.validate_transaction_reversal()
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.validate_transaction_reversal()
TO fintrans_app;

-- Automatically validate transactions before insertion or modification.
CREATE TRIGGER enforce_transaction_reversal
BEFORE INSERT OR UPDATE ON public.transactions
FOR EACH ROW
EXECUTE FUNCTION public.validate_transaction_reversal();

COMMIT;
