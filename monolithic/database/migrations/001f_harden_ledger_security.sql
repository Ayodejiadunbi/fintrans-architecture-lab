
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001f
-- MODULE: Financial Ledger Security
--
-- PURPOSE:
-- Implement restricted database permissions and protect
-- financial records against destructive operations.
-- ============================================================


-- ============================================================
-- SECTION 1: SCHEMA SECURITY
-- ============================================================

-- Prevent ordinary database users from creating arbitrary
-- objects inside the public schema.

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Prevent the application from creating database objects.

REVOKE CREATE ON SCHEMA public FROM fintrans_app;

-- Allow the application to access existing schema objects.

GRANT USAGE ON SCHEMA public TO fintrans_app;


-- ============================================================
-- SECTION 2: LEDGER TABLE PERMISSIONS
-- ============================================================

-- Remove any permissions previously granted to PUBLIC
-- on the three financial ledger tables.

REVOKE ALL PRIVILEGES ON TABLE
    public.ledger_accounts,
    public.ledger_journals,
    public.ledger_postings
FROM PUBLIC;


-- Reset the application's permissions on ledger tables.

REVOKE ALL PRIVILEGES ON TABLE
    public.ledger_accounts,
    public.ledger_journals,
    public.ledger_postings
FROM fintrans_app;


-- Grant only the permissions currently required by
-- the application to read and create ledger records.

GRANT SELECT, INSERT ON TABLE
    public.ledger_accounts,
    public.ledger_journals,
    public.ledger_postings
TO fintrans_app;


-- ============================================================
-- SECTION 3: TRANSACTION AND ACCOUNT PROTECTION
-- ============================================================

-- Prevent the application from deleting or truncating
-- financial transactions and customer accounts.

REVOKE DELETE, TRUNCATE ON TABLE
    public.transactions,
    public.accounts
FROM fintrans_app;


-- ============================================================
-- SECTION 4: AUDIT LOG PERMISSIONS
-- ============================================================

-- Remove permissions that could allow audit records
-- to be modified or destroyed by the application.

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE
    public.audit_logs
FROM fintrans_app;

-- Allow the application to create and retrieve audit records.

GRANT SELECT, INSERT ON TABLE
    public.audit_logs
TO fintrans_app;


-- ============================================================
-- SECTION 5: TRUNCATE PROTECTION FUNCTION
-- ============================================================

-- Create a reusable trigger function that prevents
-- protected financial tables from being truncated.

CREATE OR REPLACE FUNCTION public.prevent_financial_truncate()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- Reject attempts to remove all records from
    -- a protected financial table.

    RAISE EXCEPTION
        'TRUNCATE is prohibited on protected financial table %.',
        TG_TABLE_NAME

    USING ERRCODE = '55000';

END;

$$;


-- ============================================================
-- SECTION 6: REGISTER TRUNCATE PROTECTION TRIGGERS
-- ============================================================

-- Protect accounting account definitions.

CREATE TRIGGER protect_ledger_accounts_truncate

BEFORE TRUNCATE
ON public.ledger_accounts

FOR EACH STATEMENT

EXECUTE FUNCTION public.prevent_financial_truncate();


-- Protect financial journals.

CREATE TRIGGER protect_ledger_journals_truncate

BEFORE TRUNCATE
ON public.ledger_journals

FOR EACH STATEMENT

EXECUTE FUNCTION public.prevent_financial_truncate();


-- Protect debit and credit postings.

CREATE TRIGGER protect_ledger_postings_truncate

BEFORE TRUNCATE
ON public.ledger_postings

FOR EACH STATEMENT

EXECUTE FUNCTION public.prevent_financial_truncate();


-- Protect financial transaction history.

CREATE TRIGGER protect_transactions_truncate

BEFORE TRUNCATE
ON public.transactions

FOR EACH STATEMENT

EXECUTE FUNCTION public.prevent_financial_truncate();


-- Protect customer account records.

CREATE TRIGGER protect_accounts_truncate

BEFORE TRUNCATE
ON public.accounts

FOR EACH STATEMENT

EXECUTE FUNCTION public.prevent_financial_truncate();


-- Protect historical audit records.

CREATE TRIGGER protect_audit_logs_truncate

BEFORE TRUNCATE
ON public.audit_logs

FOR EACH STATEMENT

EXECUTE FUNCTION public.prevent_financial_truncate();


-- ============================================================
-- SECTION 7: AUDIT LOG IMMUTABILITY
-- ============================================================

-- Reuse our existing ledger immutability function
-- to prevent updates and deletions of audit records.

CREATE TRIGGER protect_audit_logs

BEFORE UPDATE OR DELETE
ON public.audit_logs

FOR EACH ROW

EXECUTE FUNCTION public.prevent_ledger_modification();


-- ============================================================
-- SECTION 8: SYSTEM CLEARING ACCOUNT UNIQUENESS
-- ============================================================

-- Create a partial unique index to ensure that our
-- current accounting model contains only one system
-- clearing account per supported currency.

CREATE UNIQUE INDEX idx_unique_system_ledger_currency

ON public.ledger_accounts (currency)

WHERE account_scope = 'system';


-- ============================================================
-- END OF FINANCIAL LEDGER SECURITY MIGRATION
-- ============================================================
