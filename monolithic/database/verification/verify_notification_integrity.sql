-- PROJECT: FinTrans Architecture Lab
-- MODULE: Notification Integrity Verification
--
-- PURPOSE:
-- Verify notification constraints, indexes, transaction
-- relationships, customer ownership and recipient coverage.

-- Stop execution immediately when an assertion fails.
\set ON_ERROR_STOP on

-- Use a consistent database snapshot without modifying data.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;

DO $$
DECLARE
    -- Store the number of financial notifications examined.
    v_notification_count BIGINT;

BEGIN
    -- Restrict verification to authorised test databases.
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_006_replay_test'
    ) THEN
        RAISE EXCEPTION 'Unsafe database: verification aborted';
    END IF;

    -- Count existing financial notifications.
    SELECT COUNT(*)
    INTO v_notification_count
    FROM public.notifications
    WHERE notification_type = 'transaction';


    -- ASSERTION 1: Mandatory transaction notification constraint.
    -- Confirm that the validated check constraint exists.
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.notifications'::regclass
          AND conname = 'valid_transaction_notification'
          AND contype = 'c'
          AND convalidated
    ) THEN
        RAISE EXCEPTION 'Missing transaction notification constraint';
    END IF;

    RAISE NOTICE 'ASSERTION 1 PASSED: Transaction notification constraint';


    -- ASSERTION 2: Notification read-status constraint.
    -- Confirm that the validated read-status constraint exists.
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'public.notifications'::regclass
          AND conname = 'valid_notification_read_status'
          AND contype = 'c'
          AND convalidated
    ) THEN
        RAISE EXCEPTION 'Missing notification read-status constraint';
    END IF;

    RAISE NOTICE 'ASSERTION 2 PASSED: Read-status constraint';


    -- ASSERTION 3: Unique transaction notification index.
    -- Confirm that the duplicate-prevention index is valid,
    -- unique and partial.
    IF NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class c
            ON c.oid = i.indexrelid
        WHERE i.indrelid = 'public.notifications'::regclass
          AND c.relname = 'idx_unique_transaction_notification'
          AND i.indisunique
          AND i.indisvalid
          AND i.indpred IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Missing or invalid unique notification index';
    END IF;

    RAISE NOTICE 'ASSERTION 3 PASSED: Unique notification index';


    -- ASSERTION 4: Notification history index.
    -- Confirm that the history retrieval index is valid.
    IF NOT EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class c
            ON c.oid = i.indexrelid
        WHERE i.indrelid = 'public.notifications'::regclass
          AND c.relname = 'idx_notification_user_history'
          AND i.indisvalid
    ) THEN
        RAISE EXCEPTION 'Missing or invalid notification history index';
    END IF;

    RAISE NOTICE 'ASSERTION 4 PASSED: Notification history index';


    -- ASSERTION 5: Transaction reference integrity.
    -- Every financial notification must reference an existing
    -- financial transaction.
    IF EXISTS (
        SELECT 1
        FROM public.notifications n
        LEFT JOIN public.transactions t
            ON t.id = n.transaction_id
        WHERE n.notification_type = 'transaction'
          AND t.id IS NULL
    ) THEN
        RAISE EXCEPTION 'Invalid notification transaction reference';
    END IF;

    RAISE NOTICE 'ASSERTION 5 PASSED: Transaction reference integrity';


    -- ASSERTION 6: Notification uniqueness.
    -- Each customer must receive at most one financial
    -- notification for the same transaction.
    IF EXISTS (
        SELECT user_id, transaction_id
        FROM public.notifications
        WHERE notification_type = 'transaction'
        GROUP BY user_id, transaction_id
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate financial notification detected';
    END IF;

    RAISE NOTICE 'ASSERTION 6 PASSED: Notification uniqueness';


    -- ASSERTION 7: Transaction completion integrity.
    -- Financial notifications must reference completed
    -- transactions rather than pending or failed transactions.
    IF EXISTS (
        SELECT 1
        FROM public.notifications n
        JOIN public.transactions t
            ON t.id = n.transaction_id
        WHERE n.notification_type = 'transaction'
          AND t.status IS DISTINCT FROM 'completed'
    ) THEN
        RAISE EXCEPTION 'Notification references incomplete transaction';
    END IF;

    RAISE NOTICE 'ASSERTION 7 PASSED: Transaction completion integrity';


    -- ASSERTION 8: Customer ownership.
    -- The recipient must own either the source account
    -- or the destination account of the transaction.
    IF EXISTS (
        SELECT 1
        FROM public.notifications n
        JOIN public.transactions t
            ON t.id = n.transaction_id
        WHERE n.notification_type = 'transaction'
          AND NOT EXISTS (
              SELECT 1
              FROM public.accounts a
              WHERE a.user_id = n.user_id
                AND a.id IN (
                    t.source_account_id,
                    t.destination_account_id
                )
          )
    ) THEN
        RAISE EXCEPTION 'Unauthorised financial notification recipient';
    END IF;

    RAISE NOTICE 'ASSERTION 8 PASSED: Customer ownership';


    -- ASSERTION 9: Read-status consistency.
    -- Unread notifications must have no read timestamp.
    -- Read notifications must have a read timestamp.
    IF EXISTS (
        SELECT 1
        FROM public.notifications
        WHERE (is_read = FALSE AND read_at IS NOT NULL)
           OR (is_read = TRUE AND read_at IS NULL)
    ) THEN
        RAISE EXCEPTION 'Inconsistent notification read status';
    END IF;

    RAISE NOTICE 'ASSERTION 9 PASSED: Read-status consistency';


    -- ASSERTION 10: Recipient coverage.
    -- For transactions with existing financial notifications,
    -- every distinct affected customer must receive one.
    --
    -- Historical transactions without notifications are
    -- deliberately excluded because no backfill was performed.
    IF EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE EXISTS (
            SELECT 1
            FROM public.notifications n
            WHERE n.transaction_id = t.id
              AND n.notification_type = 'transaction'
        )
        AND EXISTS (
            SELECT 1
            FROM public.accounts a
            WHERE a.id IN (
                t.source_account_id,
                t.destination_account_id
            )
            AND NOT EXISTS (
                SELECT 1
                FROM public.notifications n
                WHERE n.transaction_id = t.id
                  AND n.user_id = a.user_id
                  AND n.notification_type = 'transaction'
            )
        )
    ) THEN
        RAISE EXCEPTION 'Missing financial notification recipient';
    END IF;

    RAISE NOTICE 'ASSERTION 10 PASSED: Recipient coverage';


    -- Report how many financial notifications were examined.
    RAISE NOTICE 'Financial notifications examined: %',
        v_notification_count;

    -- Explicitly identify empty-data verification limitations.
    IF v_notification_count = 0 THEN
        RAISE NOTICE 'No financial notifications exist: financial notification data assertions passed vacuously';
    END IF;

    -- Display the final verification result.
    RAISE NOTICE 'NOTIFICATION VERIFICATION PASSED: 10 OF 10 ASSERTIONS';

END;
$$;

-- Close the read-only verification transaction.
COMMIT;
