-- ============================================================
--
--
-- PURPOSE:
-- Ensure every financial journal contains valid, balanced
-- debit and credit postings before a transaction commits.
-- ============================================================


-- ============================================================
-- SECTION 1: JOURNAL VALIDATION FUNCTION
-- ============================================================

-- Create a reusable function that validates a financial journal.
-- The parameter identifies the journal being examined.

CREATE OR REPLACE FUNCTION validate_ledger_journal(
    p_journal_id UUID
)

-- This function performs validation without returning data.
RETURNS VOID

LANGUAGE plpgsql

AS $$

DECLARE

    -- Store the combined value of all debit postings.
    v_total_debits NUMERIC;

    -- Store the combined value of all credit postings.
    v_total_credits NUMERIC;

    -- Store the total number of postings.
    v_posting_count BIGINT;

    -- Store the number of debit postings.
    v_debit_count BIGINT;

    -- Store the number of credit postings.
    v_credit_count BIGINT;

BEGIN

    -- Calculate financial totals for the specified journal.
    SELECT

        -- Add together all debit amounts.
        -- COALESCE converts a missing total into zero.
        COALESCE(
            SUM(amount) FILTER (
                WHERE entry_type = 'debit'
            ),
            0
        ),

        -- Add together all credit amounts.
        COALESCE(
            SUM(amount) FILTER (
                WHERE entry_type = 'credit'
            ),
            0
        ),

        -- Count every posting belonging to the journal.
        COUNT(*),

        -- Count debit postings separately.
        COUNT(*) FILTER (
            WHERE entry_type = 'debit'
        ),

        -- Count credit postings separately.
        COUNT(*) FILTER (
            WHERE entry_type = 'credit'
        )

    -- Store the calculated results in local variables.
    INTO
        v_total_debits,
        v_total_credits,
        v_posting_count,
        v_debit_count,
        v_credit_count

    FROM ledger_postings

    WHERE journal_id = p_journal_id;


    -- FinTrans currently requires exactly two postings:
    -- one debit and one credit per financial journal.
    IF v_posting_count <> 2
       OR v_debit_count <> 1
       OR v_credit_count <> 1

    THEN

        -- Reject incomplete or incorrectly structured journals.
        RAISE EXCEPTION
            'Journal % must contain exactly one debit and one credit.',
            p_journal_id

            USING ERRCODE = '23514';

    END IF;


    -- Ensure that the combined debit and credit amounts match.
    IF v_total_debits <> v_total_credits

    THEN

        -- Reject an unbalanced financial journal.
        RAISE EXCEPTION
            'Unbalanced journal %. Debits: %, Credits: %.',
            p_journal_id,
            v_total_debits,
            v_total_credits

            USING ERRCODE = '23514';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 2: JOURNAL INSERTION TRIGGER FUNCTION
-- ============================================================

-- Validate newly created journals before committing them.
-- This prevents empty journals from being committed.

CREATE OR REPLACE FUNCTION check_new_ledger_journal()

RETURNS TRIGGER

LANGUAGE plpgsql

AS $$

BEGIN

    -- NEW.id contains the identifier of the inserted journal.
    PERFORM validate_ledger_journal(NEW.id);

    -- Return the inserted record.
    RETURN NEW;

END;

$$;


-- ============================================================
-- SECTION 3: POSTING INSERTION TRIGGER FUNCTION
-- ============================================================

-- Validate the parent journal whenever a posting is inserted.

CREATE OR REPLACE FUNCTION check_new_ledger_posting()

RETURNS TRIGGER

LANGUAGE plpgsql

AS $$

BEGIN

    -- NEW.journal_id identifies the journal affected
    -- by the newly inserted financial posting.
    PERFORM validate_ledger_journal(NEW.journal_id);

    RETURN NEW;

END;

$$;


-- ============================================================
-- SECTION 4: DEFERRED JOURNAL CONSTRAINT TRIGGER
-- ============================================================

-- Prevent empty or incomplete financial journals from
-- being committed to the database.

CREATE CONSTRAINT TRIGGER enforce_journal_completeness

AFTER INSERT

ON ledger_journals

-- Allow validation to be deferred.
DEFERRABLE

-- Defer validation until transaction completion by default.
INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION check_new_ledger_journal();


-- ============================================================
-- SECTION 5: DEFERRED POSTING CONSTRAINT TRIGGER
-- ============================================================

-- Validate the complete journal after new postings are added.

CREATE CONSTRAINT TRIGGER enforce_journal_balance

AFTER INSERT

ON ledger_postings

DEFERRABLE

INITIALLY DEFERRED

FOR EACH ROW

EXECUTE FUNCTION check_new_ledger_posting();


-- ============================================================
-- END OF JOURNAL BALANCE ENFORCEMENT
-- ============================================================
