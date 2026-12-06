-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MODULE: Notification Integrity
-- PURPOSE: Prevent duplicate and inconsistent notifications.
-- ============================================================

-- Stop execution immediately if an error occurs.
\set ON_ERROR_STOP on

-- Begin an atomic database migration.
BEGIN;

-- Restrict migration execution to authorised test databases.
DO $$
BEGIN
    IF current_database() NOT IN (
        'fintrans_integration_test',
        'fintrans_rollback_test',
        'fintrans_migration_006_replay_test'
    ) THEN
        RAISE EXCEPTION
            'Notification migration requires an authorised test database.';
    END IF;
END;
$$;

-- Require transaction notifications to reference a transaction.
ALTER TABLE public.notifications
ADD CONSTRAINT valid_transaction_notification
CHECK (
    notification_type <> 'transaction'
    OR transaction_id IS NOT NULL
);

-- Ensure notification read status matches its read timestamp.
ALTER TABLE public.notifications
ADD CONSTRAINT valid_notification_read_status
CHECK (
    (is_read = FALSE AND read_at IS NULL)
    OR
    (is_read = TRUE AND read_at IS NOT NULL)
);

-- Prevent duplicate transaction notifications for each recipient.
CREATE UNIQUE INDEX idx_unique_transaction_notification
ON public.notifications (user_id, transaction_id)
WHERE notification_type = 'transaction';

-- Improve notification history retrieval performance.
CREATE INDEX idx_notification_user_history
ON public.notifications (user_id, created_at DESC, id DESC);

-- Commit all schema changes together.
COMMIT;

\echo 'NOTIFICATION INTEGRITY MIGRATION COMPLETED'
