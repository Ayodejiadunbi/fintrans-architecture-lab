-- ============================================================

-- PURPOSE:
-- Establish the database foundation for double-entry accounting.
--
-- Every completed financial transaction will eventually have
-- a journal containing balanced debit and credit postings.
-- ============================================================


-- ============================================================
-- SECTION 1: LEDGER ACCOUNTS
-- ============================================================

CREATE TABLE ledger_accounts (

    -- Unique identifier for each accounting account.
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Links a customer ledger account to an existing account.
    -- System accounts do not belong to individual customers.
    account_id UUID UNIQUE REFERENCES accounts(id),

    -- Unique internal accounting reference.
    account_code VARCHAR(100) NOT NULL UNIQUE,

    -- Human-readable accounting account name.
    account_name VARCHAR(150) NOT NULL,

    -- Determines whether the account represents
    -- an asset or a financial liability.
    account_category VARCHAR(20) NOT NULL
        CHECK (
            account_category IN ('asset', 'liability')
        ),

    -- Defines whether the account belongs to
    -- a customer or the FinTrans system.
    account_scope VARCHAR(20) NOT NULL
        CHECK (
            account_scope IN ('customer', 'system')
        ),

    -- Defines the normal accounting balance direction.
    normal_balance VARCHAR(10) NOT NULL
        CHECK (
            normal_balance IN ('debit', 'credit')
        ),

    -- Currency supported by this accounting account.
    currency CHAR(3) NOT NULL DEFAULT 'GBP',

    -- Records when the ledger account was created.
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Customer accounts must reference an existing account.
    -- System accounts must not reference a customer account.
    CONSTRAINT valid_ledger_account_scope CHECK (
        (
            account_scope = 'customer'
            AND account_id IS NOT NULL
            AND account_category = 'liability'
        )
        OR
        (
            account_scope = 'system'
            AND account_id IS NULL
            AND account_category = 'asset'
        )
    ),

    -- Assets normally carry debit balances.
    -- Liabilities normally carry credit balances.
    CONSTRAINT valid_normal_balance CHECK (
        (
            account_category = 'asset'
            AND normal_balance = 'debit'
        )
        OR
        (
            account_category = 'liability'
            AND normal_balance = 'credit'
        )
    ),

    -- Restricts this initial implementation to GBP.
    CONSTRAINT valid_ledger_currency
        CHECK (currency = 'GBP'),

    -- Supports currency-aware foreign key references.
    UNIQUE (id, currency)
);


-- ============================================================
-- SECTION 2: LEDGER JOURNALS
-- ============================================================

CREATE TABLE ledger_journals (

    -- Unique identifier for each accounting event.
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Links the journal to an existing transaction.
    -- UNIQUE prevents duplicate journals for one transaction.
    transaction_id UUID NOT NULL UNIQUE
        REFERENCES transactions(id),

    -- Describes the purpose of the accounting event.
    description TEXT NOT NULL,

    -- Currency associated with this journal.
    currency CHAR(3) NOT NULL DEFAULT 'GBP'
        CHECK (currency = 'GBP'),

    -- Records when the accounting event was created.
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Supports currency-aware posting references.
    UNIQUE (id, currency)
);


-- ============================================================
-- SECTION 3: LEDGER POSTINGS
-- ============================================================

CREATE TABLE ledger_postings (

    -- Unique identifier for each debit or credit entry.
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- Identifies the journal containing this posting.
    journal_id UUID NOT NULL,

    -- Identifies the accounting account affected.
    ledger_account_id UUID NOT NULL,

    -- Specifies whether this is a debit or credit entry.
    entry_type VARCHAR(10) NOT NULL
        CHECK (
            entry_type IN ('debit', 'credit')
        ),

    -- Stores an exact financial amount.
    -- NUMERIC avoids floating-point rounding errors.
    amount NUMERIC(18, 2) NOT NULL
        CHECK (
            amount > 0
            AND amount <> 'NaN'::NUMERIC
        ),

    -- Currency associated with the posting.
    currency CHAR(3) NOT NULL DEFAULT 'GBP'
        CHECK (currency = 'GBP'),

    -- Records when the posting was created.
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Ensures the posting and journal use the same currency.
    CONSTRAINT fk_posting_journal
        FOREIGN KEY (journal_id, currency)
        REFERENCES ledger_journals(id, currency),

    -- Ensures the posting and ledger account
    -- use the same currency.
    CONSTRAINT fk_posting_ledger_account
        FOREIGN KEY (ledger_account_id, currency)
        REFERENCES ledger_accounts(id, currency),

    -- Prevents duplicate entries of the same type
    -- against the same ledger account within a journal.
    CONSTRAINT unique_journal_posting
        UNIQUE (
            journal_id,
            ledger_account_id,
            entry_type
        )
);


-- ============================================================
-- SECTION 4: DATABASE INDEXES
-- ============================================================

-- Improves ledger account history and reconciliation queries.
CREATE INDEX idx_ledger_postings_account
ON ledger_postings(ledger_account_id);

-- Improves chronological journal queries.
CREATE INDEX idx_ledger_journals_created_at
ON ledger_journals(created_at);

-- Improves chronological posting queries.
CREATE INDEX idx_ledger_postings_created_at
ON ledger_postings(created_at);


-- ============================================================
-- END OF INITIAL LEDGER TABLE DEFINITIONS
-- ============================================================
