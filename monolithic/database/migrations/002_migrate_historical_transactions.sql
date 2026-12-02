
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 002
-- MODULE: Historical Financial Transaction Migration
--
-- PURPOSE:
-- Convert completed financial transactions into immutable
-- double-entry accounting journals and ledger postings.
--
-- REQUIREMENTS:
-- Execute inside a single PostgreSQL transaction.
-- Preserve original financial balances and timestamps.
-- Prevent duplicate journals and postings.
-- Validate every migrated accounting entry.
-- ============================================================


-- ============================================================
-- SECTION 1: MIGRATION CONCURRENCY PROTECTION
-- ============================================================

-- Prevent concurrent financial writes during the migration.
-- These locks remain active until the transaction ends.

LOCK TABLE
    public.accounts,
    public.transactions,
    public.ledger_accounts,
    public.ledger_journals,
    public.ledger_postings

IN SHARE ROW EXCLUSIVE MODE;


-- ============================================================
-- SECTION 2: CREATE HISTORICAL ACCOUNTING JOURNALS
-- ============================================================

-- Create exactly one accounting journal for each completed
-- financial transaction.

INSERT INTO public.ledger_journals (

    transaction_id,
    description,
    currency,
    created_at

)

SELECT

    -- Associate the journal with its original transaction.
    t.id,

    -- Preserve the transaction description.
    COALESCE(
        t.description,
        'Historical transaction: ' || t.reference
    ),

    -- Preserve the original transaction currency.
    t.currency,

    -- Preserve the original transaction completion time.
    COALESCE(t.completed_at, t.created_at)

FROM public.transactions AS t

-- Only completed transactions represent settled activity.
WHERE t.status = 'completed'

-- Prevent duplicate journals during repeated execution.
ON CONFLICT (transaction_id)

DO NOTHING;


-- ============================================================
-- SECTION 3: MAP TRANSACTIONS TO LEDGER ACCOUNTS
-- ============================================================

-- A Common Table Expression (CTE) temporarily defines
-- the debit and credit accounts required by each transaction.

WITH transaction_mapping AS (

    SELECT

        -- Retrieve the accounting journal identifier.
        j.id AS journal_id,

        -- Preserve transaction amount and currency.
        t.amount,
        t.currency,

        -- Preserve the historical posting timestamp.
        COALESCE(
            t.completed_at,
            t.created_at
        ) AS posting_timestamp,

        -- Determine which ledger account receives the debit.

        CASE

            WHEN t.transaction_type = 'deposit'
                THEN clearing_ledger.id

            WHEN t.transaction_type = 'withdrawal'
                THEN source_ledger.id

            WHEN t.transaction_type = 'transfer'
                THEN source_ledger.id

        END AS debit_account_id,

        -- Determine which ledger account receives the credit.

        CASE

            WHEN t.transaction_type = 'deposit'
                THEN destination_ledger.id

            WHEN t.transaction_type = 'withdrawal'
                THEN clearing_ledger.id

            WHEN t.transaction_type = 'transfer'
                THEN destination_ledger.id

        END AS credit_account_id

    FROM public.transactions AS t

    -- Retrieve the corresponding accounting journal.

    INNER JOIN public.ledger_journals AS j

        ON j.transaction_id = t.id

        AND j.currency = t.currency


    -- Retrieve the source customer liability ledger.

    LEFT JOIN public.ledger_accounts AS source_ledger

        ON source_ledger.account_id = t.source_account_id

        AND source_ledger.currency = t.currency

        AND source_ledger.account_scope = 'customer'

        AND source_ledger.account_category = 'liability'


    -- Retrieve the destination customer liability ledger.

    LEFT JOIN public.ledger_accounts AS destination_ledger

        ON destination_ledger.account_id =
            t.destination_account_id

        AND destination_ledger.currency = t.currency

        AND destination_ledger.account_scope = 'customer'

        AND destination_ledger.account_category = 'liability'


    -- Retrieve the currency-specific system clearing ledger.

    LEFT JOIN public.ledger_accounts AS clearing_ledger

        ON clearing_ledger.currency = t.currency

        AND clearing_ledger.account_scope = 'system'

        AND clearing_ledger.account_category = 'asset'

        AND clearing_ledger.system_account_type = 'clearing'


    -- Exclude pending and failed financial transactions.

    WHERE t.status = 'completed'

),


-- ============================================================
-- SECTION 4: GENERATE DOUBLE-ENTRY POSTINGS
-- ============================================================

-- Generate two accounting entries for each transaction:
-- one debit posting and one credit posting.

posting_data AS (

    -- Generate the debit side of each accounting journal.

    SELECT

        journal_id,

        debit_account_id AS ledger_account_id,

        'debit' AS entry_type,

        amount,

        currency,

        posting_timestamp

    FROM transaction_mapping


    -- UNION ALL combines both sets without removing records.

    UNION ALL


    -- Generate the credit side of each accounting journal.

    SELECT

        journal_id,

        credit_account_id AS ledger_account_id,

        'credit' AS entry_type,

        amount,

        currency,

        posting_timestamp

    FROM transaction_mapping

)


-- ============================================================
-- SECTION 5: INSERT ACCOUNTING POSTINGS
-- ============================================================

-- Persist the generated debit and credit entries.

INSERT INTO public.ledger_postings (

    journal_id,
    ledger_account_id,
    entry_type,
    amount,
    currency,
    created_at

)

SELECT

    journal_id,

    ledger_account_id,

    entry_type,

    amount,

    currency,

    posting_timestamp

FROM posting_data


-- Prevent duplicate postings when the migration is repeated.

ON CONFLICT (
    journal_id,
    ledger_account_id,
    entry_type
)

DO NOTHING;


-- ============================================================
-- SECTION 6: ENFORCE DEFERRED DATABASE CONSTRAINTS
-- ============================================================

-- Immediately execute deferred constraint triggers.
-- This verifies newly created journals before proceeding.

SET CONSTRAINTS ALL IMMEDIATE;


-- ============================================================
-- SECTION 7: COMPREHENSIVE MIGRATION VALIDATION
-- ============================================================

DO $$

DECLARE

    -- Store the expected and actual accounting record counts.

    v_completed_transactions BIGINT;

    v_journal_count BIGINT;

    v_posting_count BIGINT;

    -- Store records during individual integrity validation.

    v_transaction RECORD;

    v_journal RECORD;


BEGIN

    -- Count all completed financial transactions.

    SELECT COUNT(*)

    INTO v_completed_transactions

    FROM public.transactions

    WHERE status = 'completed';


    -- Count all accounting journals.

    SELECT COUNT(*)

    INTO v_journal_count

    FROM public.ledger_journals;


    -- Count all accounting postings.

    SELECT COUNT(*)

    INTO v_posting_count

    FROM public.ledger_postings;


    -- Every completed transaction must have one journal.

    IF v_journal_count <> v_completed_transactions THEN

        RAISE EXCEPTION

            'Journal count mismatch. Expected %, found %.',

            v_completed_transactions,

            v_journal_count

        USING ERRCODE = '23514';

    END IF;


    -- Every journal must have exactly two postings.

    IF v_posting_count <> v_journal_count * 2 THEN

        RAISE EXCEPTION

            'Posting count mismatch. Expected %, found %.',

            v_journal_count * 2,

            v_posting_count

        USING ERRCODE = '23514';

    END IF;


    -- Validate mandatory journal coverage for every
    -- financial transaction, including non-completed ones.

    FOR v_transaction IN

        SELECT id

        FROM public.transactions

    LOOP

        PERFORM public.validate_mandatory_journal(
            v_transaction.id
        );

    END LOOP;


    -- Validate every accounting journal individually.
    -- This includes previously existing journals if the
    -- migration is executed again.

    FOR v_journal IN

        SELECT id

        FROM public.ledger_journals

    LOOP

        -- Verify equal debit and credit amounts.

        PERFORM public.validate_ledger_journal(
            v_journal.id
        );


        -- Verify that the ledger postings correspond
        -- to the original financial transaction.

        PERFORM public.validate_transaction_journal(
            v_journal.id
        );

    END LOOP;


    -- Report successful financial integrity validation.

    RAISE NOTICE

        'Successfully verified % completed transactions.',

        v_completed_transactions;


    RAISE NOTICE

        'Successfully verified % accounting journals.',

        v_journal_count;


    RAISE NOTICE

        'Successfully verified % double-entry postings.',

        v_posting_count;


END;

$$;


-- ============================================================
-- END OF MIGRATION 002
-- ============================================================
