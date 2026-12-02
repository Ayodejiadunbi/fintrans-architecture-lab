
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Automated Ledger Balance Verification
--
-- PURPOSE:
-- Independently verify the integrity of existing financial
-- transactions, accounting journals and ledger postings.
--
-- SAFETY:
-- This script uses a read-only transaction and does not
-- modify financial records.
-- ============================================================


-- Use a consistent database snapshot throughout verification.

BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;


DO $$

DECLARE

    -- Count successfully completed assertions.

    v_passed_tests INTEGER := 0;

    -- Store the number of inconsistent financial records.

    v_invalid_count BIGINT;

    -- Store individual accounting journal identifiers.

    v_journal_id UUID;

    -- Store the total number of accounting journals.

    v_journal_count BIGINT;


BEGIN

    -- ========================================================
    -- ASSERTION 1: COMPLETED TRANSACTION JOURNAL COVERAGE
    -- ========================================================

    -- Find completed transactions without exactly one journal.

    SELECT COUNT(*)
    INTO v_invalid_count
    FROM public.transactions AS t
    WHERE t.status = 'completed'
    AND (

        SELECT COUNT(*)
        FROM public.ledger_journals AS lj
        WHERE lj.transaction_id = t.id

    ) <> 1;


    -- Stop verification if any invalid transaction exists.

    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 1 FAILED: % completed transactions have invalid journal coverage.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'ASSERTION 1 PASSED: Every completed transaction has exactly one journal.';


    -- ========================================================
    -- ASSERTION 2: NON-COMPLETED TRANSACTION PROTECTION
    -- ========================================================

    -- Pending and failed transactions must not have journals.

    SELECT COUNT(*)
    INTO v_invalid_count
    FROM public.ledger_journals AS lj
    JOIN public.transactions AS t
        ON t.id = lj.transaction_id
    WHERE t.status <> 'completed';


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 2 FAILED: % journals belong to non-completed transactions.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'ASSERTION 2 PASSED: Non-completed transactions have no journals.';


    -- ========================================================
    -- ASSERTION 3: JOURNAL POSTING COMPLETENESS
    -- ========================================================

    -- Every journal must contain exactly two postings:
    -- one debit and one credit.
    --
    -- LEFT JOIN also detects journals with no postings.

    SELECT COUNT(*)
    INTO v_invalid_count
    FROM (

        SELECT lj.id

        FROM public.ledger_journals AS lj

        LEFT JOIN public.ledger_postings AS lp
            ON lp.journal_id = lj.id

        GROUP BY lj.id

        HAVING COUNT(lp.id) <> 2

        OR COUNT(lp.id) FILTER (
            WHERE lp.entry_type = 'debit'
        ) <> 1

        OR COUNT(lp.id) FILTER (
            WHERE lp.entry_type = 'credit'
        ) <> 1

    ) AS invalid_journals;


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 3 FAILED: % journals contain invalid posting structures.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'ASSERTION 3 PASSED: Every journal has one debit and one credit.';


    -- ========================================================
    -- ASSERTION 4: INDIVIDUAL JOURNAL BALANCE
    -- ========================================================

    -- Compare debit and credit totals for every journal.

    SELECT COUNT(*)
    INTO v_invalid_count
    FROM (

        SELECT lj.id

        FROM public.ledger_journals AS lj

        LEFT JOIN public.ledger_postings AS lp
            ON lp.journal_id = lj.id

        GROUP BY lj.id

        HAVING COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'debit'
            ),

            0

        ) <> COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'credit'
            ),

            0

        )

    ) AS unbalanced_journals;


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 4 FAILED: % accounting journals are unbalanced.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'ASSERTION 4 PASSED: Every accounting journal is balanced.';


    -- ========================================================
    -- ASSERTION 5: CURRENCY-LEVEL ACCOUNTING BALANCE
    -- ========================================================

    -- Verify debit and credit totals independently for
    -- every supported currency.
    --
    -- Never combine monetary totals across currencies.

    SELECT COUNT(*)
    INTO v_invalid_count
    FROM (

        SELECT c.code

        FROM public.currencies AS c

        LEFT JOIN public.ledger_postings AS lp
            ON lp.currency = c.code

        GROUP BY c.code

        HAVING COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'debit'
            ),

            0

        ) <> COALESCE(

            SUM(lp.amount) FILTER (
                WHERE lp.entry_type = 'credit'
            ),

            0

        )

    ) AS unbalanced_currencies;


    IF v_invalid_count > 0 THEN

        RAISE EXCEPTION
            'ASSERTION 5 FAILED: % currencies have accounting discrepancies.',
            v_invalid_count;

    END IF;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'ASSERTION 5 PASSED: All supported currencies are balanced.';


    -- ========================================================
    -- ASSERTION 6: TRANSACTION AND JOURNAL CONSISTENCY
    -- ========================================================

    -- Reuse our existing financial validation function
    -- to inspect every accounting journal.
    --
    -- This verifies transaction amount, currency and
    -- the expected debit and credit ledger accounts.

    FOR v_journal_id IN

        SELECT id
        FROM public.ledger_journals
        ORDER BY id

    LOOP

        PERFORM public.validate_transaction_journal(
            v_journal_id
        );

    END LOOP;


    -- Count the successfully inspected accounting journals.

    SELECT COUNT(*)
    INTO v_journal_count
    FROM public.ledger_journals;


    v_passed_tests := v_passed_tests + 1;

    RAISE NOTICE
        'ASSERTION 6 PASSED: All % journals match their financial transactions.',
        v_journal_count;


    -- ========================================================
    -- FINAL VERIFICATION STATUS
    -- ========================================================

    IF v_passed_tests <> 6 THEN

        RAISE EXCEPTION
            'LEDGER VERIFICATION FAILED: % of 6 assertions passed.',
            v_passed_tests;

    END IF;


    RAISE NOTICE
        'LEDGER VERIFICATION PASSED: % of 6 assertions successful.',
        v_passed_tests;


END;

$$;


-- Complete the read-only verification transaction.

COMMIT;


-- ============================================================
-- END OF AUTOMATED LEDGER BALANCE VERIFICATION
-- ============================================================
