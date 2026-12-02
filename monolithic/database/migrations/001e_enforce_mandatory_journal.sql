
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001e
-- MODULE: Mandatory Journal Enforcement
--
-- PURPOSE:
-- Require completed transactions to have financial journals
-- and protect completed financial transaction records.
-- ============================================================


-- ============================================================
-- SECTION 1: MANDATORY JOURNAL VALIDATION
-- ============================================================

-- Create a function that checks whether a financial
-- transaction has the required accounting journal.

CREATE OR REPLACE FUNCTION validate_mandatory_journal(
    p_transaction_id UUID
)

RETURNS VOID
LANGUAGE plpgsql

AS $$

DECLARE

    -- Store the current status of the financial transaction.
    v_transaction_status VARCHAR(20);

    -- Store the number of associated financial journals.
    v_journal_count BIGINT;

BEGIN

    -- Retrieve the transaction's final database status.
    SELECT status
    INTO v_transaction_status
    FROM transactions
    WHERE id = p_transaction_id;

    -- If the transaction no longer exists, there is
    -- no remaining transaction record to validate.
    IF NOT FOUND THEN
        RETURN;
    END IF;

    -- Count journals associated with this transaction.
    SELECT COUNT(*)
    INTO v_journal_count
    FROM ledger_journals
    WHERE transaction_id = p_transaction_id;

    -- Completed transactions must have exactly one journal.
    IF v_transaction_status = 'completed'
       AND v_journal_count <> 1 THEN

        RAISE EXCEPTION
            'Completed transaction % requires exactly one journal.',
            p_transaction_id

        USING ERRCODE = '23514';

    END IF;

    -- Pending and failed transactions must not have
    -- committed financial journals.
    IF v_transaction_status <> 'completed'
       AND v_journal_count <> 0 THEN

        RAISE EXCEPTION
            'Non-completed transaction % cannot have a journal.',
            p_transaction_id

        USING ERRCODE = '23514';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 2: MANDATORY JOURNAL TRIGGER FUNCTION
-- ============================================================

-- Automatically validate transactions after insertion
-- or modification.

CREATE OR REPLACE FUNCTION check_mandatory_journal()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- Pass the affected transaction ID to the validator.
    PERFORM validate_mandatory_journal(NEW.id);

    -- Return the affected transaction record.
    RETURN NEW;

END;

$$;


-- ============================================================
-- SECTION 3: DEFERRED MANDATORY JOURNAL TRIGGER
-- ============================================================

-- Delay validation until transaction completion.
-- This allows the application to create the transaction
-- and its journal within the same atomic operation.

CREATE CONSTRAINT TRIGGER enforce_mandatory_journal

AFTER INSERT OR UPDATE

ON transactions

DEFERRABLE
INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION check_mandatory_journal();


-- ============================================================
-- SECTION 4: COMPLETED TRANSACTION IMMUTABILITY
-- ============================================================

-- Prevent completed financial transactions from being
-- modified or deleted after completion.

CREATE OR REPLACE FUNCTION protect_completed_transaction()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- OLD represents the existing database record
    -- before the requested modification.
    IF OLD.status = 'completed' THEN

        RAISE EXCEPTION
            'Completed transaction % is immutable. Operation % prohibited.',
            OLD.id,
            TG_OP

        USING ERRCODE = '55000';

    END IF;

    -- For permitted deletion of non-completed records,
    -- return the original record.
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;

    -- For permitted updates, return the modified record.
    RETURN NEW;

END;

$$;


-- ============================================================
-- SECTION 5: COMPLETED TRANSACTION PROTECTION TRIGGER
-- ============================================================

-- Execute the protection function before any update
-- or deletion of a financial transaction.

CREATE TRIGGER enforce_completed_transaction_immutability

BEFORE UPDATE OR DELETE

ON transactions

FOR EACH ROW

EXECUTE FUNCTION protect_completed_transaction();


-- ============================================================
-- END OF MANDATORY JOURNAL ENFORCEMENT
-- ============================================================
