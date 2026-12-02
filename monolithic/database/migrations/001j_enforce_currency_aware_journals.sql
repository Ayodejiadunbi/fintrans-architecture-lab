
-- ============================================================

-- PURPOSE:
-- Replace the GBP-only journal validator with a dynamic
-- multi-currency financial journal validation function.
-- ============================================================


-- Replace the existing function while preserving
-- its associated database constraint trigger.

CREATE OR REPLACE FUNCTION public.validate_transaction_journal(
    p_journal_id UUID
)

RETURNS VOID
LANGUAGE plpgsql

SET search_path = pg_catalog, public

AS $$

DECLARE

    -- Store the complete financial transaction record.
    v_transaction public.transactions%ROWTYPE;

    -- Store the complete financial journal record.
    v_journal public.ledger_journals%ROWTYPE;

    -- Store the expected debit ledger account ID.
    v_expected_debit UUID;

    -- Store the expected credit ledger account ID.
    v_expected_credit UUID;

    -- Store the dynamically generated clearing account code.
    v_clearing_account_code TEXT;

    -- Count correctly recorded debit postings.
    v_valid_debit_count BIGINT;

    -- Count correctly recorded credit postings.
    v_valid_credit_count BIGINT;

BEGIN

    -- ========================================================
    -- SECTION 1: RETRIEVE THE FINANCIAL JOURNAL
    -- ========================================================

    -- Retrieve the journal using its unique identifier.

    SELECT *
    INTO v_journal
    FROM public.ledger_journals
    WHERE id = p_journal_id;

    -- Reject validation if the journal does not exist.

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Financial journal does not exist.'
        USING ERRCODE = '23514';

    END IF;


    -- ========================================================
    -- SECTION 2: RETRIEVE THE ASSOCIATED TRANSACTION
    -- ========================================================

    -- Retrieve the transaction associated with the journal.

    SELECT *
    INTO v_transaction
    FROM public.transactions
    WHERE id = v_journal.transaction_id;

    -- Reject journals without an associated transaction.

    IF NOT FOUND THEN

        RAISE EXCEPTION
            'Associated transaction does not exist.'
        USING ERRCODE = '23514';

    END IF;


    -- ========================================================
    -- SECTION 3: VALIDATE TRANSACTION STATUS
    -- ========================================================

    -- Only completed transactions may have financial journals.

    IF v_transaction.status <> 'completed' THEN

        RAISE EXCEPTION
            'Journal requires a completed transaction.'
        USING ERRCODE = '23514';

    END IF;


    -- ========================================================
    -- SECTION 4: VALIDATE CURRENCY CONSISTENCY
    -- ========================================================

    -- Ensure the journal and transaction currencies match.

    IF v_transaction.currency <> v_journal.currency THEN

        RAISE EXCEPTION
            'Transaction and journal currencies do not match.'
        USING ERRCODE = '23514';

    END IF;

    -- Reuse our existing currency precision validator.

    PERFORM public.validate_currency_precision(
        v_transaction.amount,
        v_transaction.currency
    );


    -- ========================================================
    -- SECTION 5: GENERATE THE CLEARING ACCOUNT CODE
    -- ========================================================

    -- Dynamically select the appropriate clearing account.
    --
    -- Examples:
    -- GBP becomes SYSTEM_CLEARING_GBP.
    -- USD becomes SYSTEM_CLEARING_USD.
    -- NGN becomes SYSTEM_CLEARING_NGN.

    v_clearing_account_code :=
        'SYSTEM_CLEARING_' ||
        TRIM(v_transaction.currency);


    -- ========================================================
    -- SECTION 6: DETERMINE EXPECTED ACCOUNTING ENTRIES
    -- ========================================================

    CASE v_transaction.transaction_type

        -- ====================================================
        -- DEPOSIT
        --
        -- Debit: System clearing asset account.
        -- Credit: Customer liability account.
        -- ====================================================

        WHEN 'deposit' THEN

            -- Retrieve the currency-specific clearing account.

            SELECT id
            INTO v_expected_debit
            FROM public.ledger_accounts
            WHERE account_code = v_clearing_account_code
            AND account_scope = 'system'
            AND account_category = 'asset'
            AND currency = v_transaction.currency;

            -- Retrieve the customer's destination ledger account.

            SELECT id
            INTO v_expected_credit
            FROM public.ledger_accounts
            WHERE account_id =
                v_transaction.destination_account_id
            AND account_scope = 'customer'
            AND account_category = 'liability'
            AND currency = v_transaction.currency;


        -- ====================================================
        -- WITHDRAWAL
        --
        -- Debit: Customer liability account.
        -- Credit: System clearing asset account.
        -- ====================================================

        WHEN 'withdrawal' THEN

            -- Retrieve the customer's source ledger account.

            SELECT id
            INTO v_expected_debit
            FROM public.ledger_accounts
            WHERE account_id =
                v_transaction.source_account_id
            AND account_scope = 'customer'
            AND account_category = 'liability'
            AND currency = v_transaction.currency;

            -- Retrieve the currency-specific clearing account.

            SELECT id
            INTO v_expected_credit
            FROM public.ledger_accounts
            WHERE account_code = v_clearing_account_code
            AND account_scope = 'system'
            AND account_category = 'asset'
            AND currency = v_transaction.currency;


        -- ====================================================
        -- TRANSFER
        --
        -- Debit: Sender's liability account.
        -- Credit: Recipient's liability account.
        -- ====================================================

        WHEN 'transfer' THEN

            -- Retrieve the sender's ledger account.

            SELECT id
            INTO v_expected_debit
            FROM public.ledger_accounts
            WHERE account_id =
                v_transaction.source_account_id
            AND account_scope = 'customer'
            AND account_category = 'liability'
            AND currency = v_transaction.currency;

            -- Retrieve the recipient's ledger account.

            SELECT id
            INTO v_expected_credit
            FROM public.ledger_accounts
            WHERE account_id =
                v_transaction.destination_account_id
            AND account_scope = 'customer'
            AND account_category = 'liability'
            AND currency = v_transaction.currency;


        -- Reject unsupported financial transaction types.

        ELSE

            RAISE EXCEPTION
                'Unsupported transaction type: %.',
                v_transaction.transaction_type
            USING ERRCODE = '23514';

    END CASE;


    -- ========================================================
    -- SECTION 7: VALIDATE EXPECTED LEDGER ACCOUNTS
    -- ========================================================

    -- Both expected ledger accounts must exist.

    IF v_expected_debit IS NULL
       OR v_expected_credit IS NULL
    THEN

        RAISE EXCEPTION
            'Required ledger accounts are missing for currency %.',
            v_transaction.currency
        USING ERRCODE = '23514';

    END IF;

    -- Prevent a journal from debiting and crediting
    -- the same ledger account.

    IF v_expected_debit = v_expected_credit THEN

        RAISE EXCEPTION
            'Debit and credit accounts must be different.'
        USING ERRCODE = '23514';

    END IF;


    -- ========================================================
    -- SECTION 8: VALIDATE DEBIT POSTING
    -- ========================================================

    -- Count debit postings matching the expected account,
    -- transaction amount and transaction currency.

    SELECT COUNT(*)
    INTO v_valid_debit_count
    FROM public.ledger_postings
    WHERE journal_id = p_journal_id
    AND entry_type = 'debit'
    AND ledger_account_id = v_expected_debit
    AND amount = v_transaction.amount
    AND currency = v_transaction.currency;


    -- ========================================================
    -- SECTION 9: VALIDATE CREDIT POSTING
    -- ========================================================

    -- Count credit postings matching the expected account,
    -- transaction amount and transaction currency.

    SELECT COUNT(*)
    INTO v_valid_credit_count
    FROM public.ledger_postings
    WHERE journal_id = p_journal_id
    AND entry_type = 'credit'
    AND ledger_account_id = v_expected_credit
    AND amount = v_transaction.amount
    AND currency = v_transaction.currency;


    -- ========================================================
    -- SECTION 10: FINAL CONSISTENCY VALIDATION
    -- ========================================================

    -- Require exactly one matching debit and credit posting.
    -- The existing journal balance validator separately
    -- enforces the total number of postings and their balance.

    IF v_valid_debit_count <> 1
       OR v_valid_credit_count <> 1
    THEN

        RAISE EXCEPTION
            'Journal % does not match transaction %.',
            p_journal_id,
            v_transaction.id
        USING ERRCODE = '23514';

    END IF;

END;

$$;


-- ============================================================
-- SECTION 11: DATABASE DOCUMENTATION
-- ============================================================

-- Store the function's purpose in PostgreSQL metadata.

COMMENT ON FUNCTION
public.validate_transaction_journal(UUID)

IS

'Validates financial journals using currency-specific clearing accounts and matching debit and credit postings.';


-- ============================================================
-- END OF MIGRATION 001j
-- ============================================================
