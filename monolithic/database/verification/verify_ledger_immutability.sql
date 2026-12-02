
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Ledger Immutability Testing
--
-- PURPOSE:
-- Verify that existing financial accounting records
-- cannot be modified or deleted directly.
-- ============================================================


-- Begin an isolated test transaction.

BEGIN;


DO $$

DECLARE

    -- Store existing financial record identifiers.

    v_ledger_account_id UUID;
    v_journal_id UUID;
    v_posting_id UUID;
    v_transaction_id UUID;

    -- Count successfully completed security tests.

    v_passed_tests INTEGER := 0;


BEGIN

    -- Retrieve an existing ledger account.

    SELECT id
    INTO STRICT v_ledger_account_id
    FROM public.ledger_accounts
    LIMIT 1;


    -- Retrieve an existing accounting journal.

    SELECT id
    INTO STRICT v_journal_id
    FROM public.ledger_journals
    LIMIT 1;


    -- Retrieve an existing accounting posting.

    SELECT id
    INTO STRICT v_posting_id
    FROM public.ledger_postings
    LIMIT 1;


    -- Retrieve an existing completed transaction.

    SELECT id
    INTO STRICT v_transaction_id
    FROM public.transactions
    WHERE status = 'completed'
    LIMIT 1;


    -- ========================================================
    -- TEST 1: Prevent ledger account modification.
    -- ========================================================

    BEGIN

        UPDATE public.ledger_accounts

        SET account_name = 'UNAUTHORISED MODIFICATION'

        WHERE id = v_ledger_account_id;


        -- Fail if the modification was permitted.

        RAISE EXCEPTION
            'TEST 1 FAILED: Ledger account was modified.';


    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 1 PASSED: Ledger account modification rejected.';

    END;


    -- ========================================================
    -- TEST 2: Prevent accounting journal modification.
    -- ========================================================

    BEGIN

        UPDATE public.ledger_journals

        SET description = 'UNAUTHORISED MODIFICATION'

        WHERE id = v_journal_id;


        RAISE EXCEPTION
            'TEST 2 FAILED: Accounting journal was modified.';


    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 2 PASSED: Accounting journal modification rejected.';

    END;


    -- ========================================================
    -- TEST 3: Prevent financial posting modification.
    -- ========================================================

    BEGIN

        UPDATE public.ledger_postings

        SET amount = amount + 1

        WHERE id = v_posting_id;


        RAISE EXCEPTION
            'TEST 3 FAILED: Financial posting was modified.';


    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 3 PASSED: Financial posting modification rejected.';

    END;


    -- ========================================================
    -- TEST 4: Prevent financial posting deletion.
    -- ========================================================

    BEGIN

        DELETE FROM public.ledger_postings

        WHERE id = v_posting_id;


        RAISE EXCEPTION
            'TEST 4 FAILED: Financial posting was deleted.';


    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 4 PASSED: Financial posting deletion rejected.';

    END;


    -- ========================================================
    -- TEST 5: Prevent completed transaction modification.
    -- ========================================================

    BEGIN

        UPDATE public.transactions

        SET amount = amount + 1

        WHERE id = v_transaction_id;


        RAISE EXCEPTION
            'TEST 5 FAILED: Completed transaction was modified.';


    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 5 PASSED: Completed transaction modification rejected.';

    END;


    -- ========================================================
    -- TEST 6: Prevent completed transaction deletion.
    -- ========================================================

    BEGIN

        DELETE FROM public.transactions

        WHERE id = v_transaction_id;


        RAISE EXCEPTION
            'TEST 6 FAILED: Completed transaction was deleted.';


    EXCEPTION

        WHEN SQLSTATE '55000' THEN

            v_passed_tests := v_passed_tests + 1;

            RAISE NOTICE
                'TEST 6 PASSED: Completed transaction deletion rejected.';

    END;


    -- ========================================================
    -- FINAL TEST VALIDATION
    -- ========================================================

    -- Ensure all six immutability tests passed.

    IF v_passed_tests <> 6 THEN

        RAISE EXCEPTION
            'IMMUTABILITY TEST FAILED: Only % of 6 tests passed.',
            v_passed_tests;

    END IF;


    -- Report the final test result.

    RAISE NOTICE
        'IMMUTABILITY TEST PASSED: % of 6 tests successful.',
        v_passed_tests;


END;

$$;


-- Roll back the entire test transaction.
-- No test modifications should persist.

ROLLBACK;


-- ============================================================
-- END OF LEDGER IMMUTABILITY TESTING
-- ============================================================
