
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001d
-- PURPOSE: Validate transaction-to-journal consistency.
-- ============================================================

-- Create a function that validates the financial journal
-- against its associated transaction.

CREATE OR REPLACE FUNCTION validate_transaction_journal(
    p_journal_id UUID
)

RETURNS VOID
LANGUAGE plpgsql

AS $$

DECLARE

    -- Store the original transaction and journal records.
    v_transaction transactions%ROWTYPE;
    v_journal ledger_journals%ROWTYPE;

    -- Store the expected debit and credit account identifiers.
    v_expected_debit UUID;
    v_expected_credit UUID;

    -- Count the correctly recorded debit and credit postings.
    v_valid_debit_count BIGINT;
    v_valid_credit_count BIGINT;

BEGIN

    -- Retrieve the financial journal.
    SELECT *
    INTO v_journal
    FROM ledger_journals
    WHERE id = p_journal_id;

    -- Reject a journal that does not exist.
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Financial journal does not exist.'
        USING ERRCODE = '23514';
    END IF;

    -- Retrieve the transaction associated with the journal.
    SELECT *
    INTO v_transaction
    FROM transactions
    WHERE id = v_journal.transaction_id;

    -- Reject a missing transaction.
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Associated transaction does not exist.'
        USING ERRCODE = '23514';
    END IF;

    -- Only completed transactions may have posted journals.
    IF v_transaction.status <> 'completed' THEN
        RAISE EXCEPTION 'Journal requires a completed transaction.'
        USING ERRCODE = '23514';
    END IF;

    -- Ensure the transaction and journal currencies match.
    IF v_transaction.currency <> v_journal.currency THEN
        RAISE EXCEPTION 'Transaction and journal currencies do not match.'
        USING ERRCODE = '23514';
    END IF;

    -- Determine the correct accounting accounts based
    -- on the type of financial transaction.

    CASE v_transaction.transaction_type

        -- DEPOSIT:
        -- Debit the system clearing asset.
        -- Credit the customer liability account.

        WHEN 'deposit' THEN

            SELECT id
            INTO v_expected_debit
            FROM ledger_accounts
            WHERE account_code = 'SYSTEM_CLEARING_GBP'
              AND account_scope = 'system'
              AND currency = v_transaction.currency;

            SELECT id
            INTO v_expected_credit
            FROM ledger_accounts
            WHERE account_id = v_transaction.destination_account_id
              AND currency = v_transaction.currency;

        -- WITHDRAWAL:
        -- Debit the customer liability account.
        -- Credit the system clearing asset.

        WHEN 'withdrawal' THEN

            SELECT id
            INTO v_expected_debit
            FROM ledger_accounts
            WHERE account_id = v_transaction.source_account_id
              AND currency = v_transaction.currency;

            SELECT id
            INTO v_expected_credit
            FROM ledger_accounts
            WHERE account_code = 'SYSTEM_CLEARING_GBP'
              AND account_scope = 'system'
              AND currency = v_transaction.currency;

        -- TRANSFER:
        -- Debit the source customer liability account.
        -- Credit the destination customer liability account.

        WHEN 'transfer' THEN

            SELECT id
            INTO v_expected_debit
            FROM ledger_accounts
            WHERE account_id = v_transaction.source_account_id
              AND currency = v_transaction.currency;

            SELECT id
            INTO v_expected_credit
            FROM ledger_accounts
            WHERE account_id = v_transaction.destination_account_id
              AND currency = v_transaction.currency;

        -- Reject unsupported financial transaction types.

        ELSE

            RAISE EXCEPTION 'Unsupported transaction type: %.',
                v_transaction.transaction_type
            USING ERRCODE = '23514';

    END CASE;

    -- Ensure that both required ledger accounts exist.
    IF v_expected_debit IS NULL
       OR v_expected_credit IS NULL THEN

        RAISE EXCEPTION 'Required ledger accounts are missing.'
        USING ERRCODE = '23514';

    END IF;

    -- Prevent debiting and crediting the same ledger account.
    IF v_expected_debit = v_expected_credit THEN

        RAISE EXCEPTION 'Debit and credit accounts must be different.'
        USING ERRCODE = '23514';

    END IF;

    -- Verify that the debit posting matches the correct
    -- account, transaction amount and currency.

    SELECT COUNT(*)
    INTO v_valid_debit_count
    FROM ledger_postings
    WHERE journal_id = p_journal_id
      AND entry_type = 'debit'
      AND ledger_account_id = v_expected_debit
      AND amount = v_transaction.amount
      AND currency = v_transaction.currency;

    -- Verify that the credit posting matches the correct
    -- account, transaction amount and currency.

    SELECT COUNT(*)
    INTO v_valid_credit_count
    FROM ledger_postings
    WHERE journal_id = p_journal_id
      AND entry_type = 'credit'
      AND ledger_account_id = v_expected_credit
      AND amount = v_transaction.amount
      AND currency = v_transaction.currency;

    -- Reject journals that do not accurately represent
    -- their associated financial transactions.

    IF v_valid_debit_count <> 1
       OR v_valid_credit_count <> 1 THEN

        RAISE EXCEPTION
            'Journal % does not match transaction %.',
            p_journal_id,
            v_transaction.id
        USING ERRCODE = '23514';

    END IF;

END;

$$;


-- ============================================================
-- TRIGGER FUNCTION
-- ============================================================

-- Automatically validate a newly created financial journal.

CREATE OR REPLACE FUNCTION check_transaction_journal()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- Pass the newly inserted journal ID to the validator.
    PERFORM validate_transaction_journal(NEW.id);

    -- Return the inserted journal record.
    RETURN NEW;

END;

$$;


-- ============================================================
-- DEFERRED CONSTRAINT TRIGGER
-- ============================================================

-- Validate transaction consistency at transaction completion,
-- after all required financial postings have been inserted.

CREATE CONSTRAINT TRIGGER enforce_transaction_consistency

AFTER INSERT
ON ledger_journals
DEFERRABLE
INITIALLY DEFERRED
FOR EACH ROW

EXECUTE FUNCTION check_transaction_journal();

-- END OF MIGRATION
