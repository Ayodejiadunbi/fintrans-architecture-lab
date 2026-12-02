
-- PURPOSE:
-- Protect historical accounting records against modification
-- and deletion through ordinary database operations.
-- ============================================================


-- ============================================================
-- SECTION 1: IMMUTABILITY FUNCTION
-- ============================================================

-- Create a reusable PostgreSQL trigger function.
CREATE OR REPLACE FUNCTION prevent_ledger_modification()

-- Specify that this function will be called by a trigger.
RETURNS TRIGGER

-- Use PostgreSQL's procedural programming language.
LANGUAGE plpgsql

AS $$

BEGIN

    -- Reject any attempt to modify or delete
    -- an existing financial ledger record.
    RAISE EXCEPTION
        'Ledger records are immutable. Operation % on table % is prohibited.',
        TG_OP,
        TG_TABLE_NAME

        -- SQLSTATE 55000 represents an operation that
        -- cannot be performed in the current object state.
        USING ERRCODE = '55000';

END;

$$;


-- ============================================================
-- SECTION 2: PROTECT LEDGER JOURNALS
-- ============================================================

-- Prevent existing accounting journals from being
-- updated or deleted.
CREATE TRIGGER protect_ledger_journals

-- Execute the function before the modification occurs.
BEFORE UPDATE OR DELETE

-- Identify the database table being protected.
ON ledger_journals

-- Execute the trigger separately for each affected row.
FOR EACH ROW

-- Call the immutability function defined above.
EXECUTE FUNCTION prevent_ledger_modification();


-- ============================================================
-- SECTION 3: PROTECT LEDGER POSTINGS
-- ============================================================

-- Prevent historical debit and credit entries
-- from being updated or deleted.
CREATE TRIGGER protect_ledger_postings

BEFORE UPDATE OR DELETE

ON ledger_postings

FOR EACH ROW

EXECUTE FUNCTION prevent_ledger_modification();


-- ============================================================
-- SECTION 4: PROTECT LEDGER ACCOUNTS
-- ============================================================

-- Prevent changes to accounting account definitions
-- that could alter the interpretation of historical records.
CREATE TRIGGER protect_ledger_accounts

BEFORE UPDATE OR DELETE

ON ledger_accounts

FOR EACH ROW

EXECUTE FUNCTION prevent_ledger_modification();


-- ============================================================
-- END OF INITIAL IMMUTABILITY CONTROLS
-- ============================================================
