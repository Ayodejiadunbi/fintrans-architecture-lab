
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001h
-- MODULE: Multi-Currency Financial Constraints
--
-- PURPOSE:
-- Remove GBP-only restrictions, enforce supported currencies,
-- maintain currency consistency and protect monetary precision.
-- ============================================================


-- ============================================================
-- SECTION 1: REMOVE GBP-ONLY CONSTRAINTS
-- ============================================================

-- Allow ledger accounts to support currencies other than GBP.

ALTER TABLE public.ledger_accounts
DROP CONSTRAINT valid_ledger_currency;


-- Allow financial journals to support multiple currencies.

ALTER TABLE public.ledger_journals
DROP CONSTRAINT ledger_journals_currency_check;


-- Allow debit and credit postings in supported currencies.

ALTER TABLE public.ledger_postings
DROP CONSTRAINT ledger_postings_currency_check;


-- ============================================================
-- SECTION 2: STANDARDISE THE CURRENCY REFERENCE TYPE
-- ============================================================

-- Match the currency reference column to the existing
-- CHAR(3) currency columns used by our financial tables.

ALTER TABLE public.currencies
ALTER COLUMN code TYPE CHAR(3);


-- ============================================================
-- SECTION 3: CURRENCY FOREIGN KEY CONSTRAINTS
-- ============================================================

-- Require every customer account to reference
-- a supported currency definition.

ALTER TABLE public.accounts

ADD CONSTRAINT fk_accounts_currency

FOREIGN KEY (currency)
REFERENCES public.currencies(code);


-- Require every financial transaction to reference
-- a supported currency definition.

ALTER TABLE public.transactions

ADD CONSTRAINT fk_transactions_currency

FOREIGN KEY (currency)
REFERENCES public.currencies(code);


-- Require every accounting account to reference
-- a supported currency definition.

ALTER TABLE public.ledger_accounts

ADD CONSTRAINT fk_ledger_accounts_currency

FOREIGN KEY (currency)
REFERENCES public.currencies(code);


-- Require every financial journal to reference
-- a supported currency definition.

ALTER TABLE public.ledger_journals

ADD CONSTRAINT fk_ledger_journals_currency

FOREIGN KEY (currency)
REFERENCES public.currencies(code);


-- Require every debit and credit posting to reference
-- a supported currency definition.

ALTER TABLE public.ledger_postings

ADD CONSTRAINT fk_ledger_postings_currency

FOREIGN KEY (currency)
REFERENCES public.currencies(code);


-- ============================================================
-- SECTION 4: COMPOSITE UNIQUE CONSTRAINTS
-- ============================================================

-- Make the combination of customer account ID and currency
-- available as a composite foreign key target.

ALTER TABLE public.accounts

ADD CONSTRAINT unique_account_id_currency

UNIQUE (id, currency);


-- Make the combination of transaction ID and currency
-- available as a composite foreign key target.

ALTER TABLE public.transactions

ADD CONSTRAINT unique_transaction_id_currency

UNIQUE (id, currency);


-- ============================================================
-- SECTION 5: TRANSACTION CURRENCY CONSISTENCY
-- ============================================================

-- Ensure the source account uses the same currency
-- as the financial transaction.

ALTER TABLE public.transactions

ADD CONSTRAINT fk_transaction_source_currency

FOREIGN KEY (source_account_id, currency)

REFERENCES public.accounts(id, currency);


-- Ensure the destination account uses the same currency
-- as the financial transaction.

ALTER TABLE public.transactions

ADD CONSTRAINT fk_transaction_destination_currency

FOREIGN KEY (destination_account_id, currency)

REFERENCES public.accounts(id, currency);


-- ============================================================
-- SECTION 6: LEDGER CURRENCY CONSISTENCY
-- ============================================================

-- Ensure customer ledger accounts use the same currency
-- as their corresponding customer accounts.
--
-- System accounts have a NULL customer account ID,
-- so this relationship does not apply to them.

ALTER TABLE public.ledger_accounts

ADD CONSTRAINT fk_ledger_customer_account_currency

FOREIGN KEY (account_id, currency)

REFERENCES public.accounts(id, currency);


-- Ensure each financial journal uses the same currency
-- as its associated financial transaction.

ALTER TABLE public.ledger_journals

ADD CONSTRAINT fk_journal_transaction_currency

FOREIGN KEY (transaction_id, currency)

REFERENCES public.transactions(id, currency);


-- ============================================================
-- SECTION 7: REMOVE FIXED NUMERIC SCALE
-- ============================================================

-- Use exact NUMERIC values without automatic fixed-scale
-- rounding. Currency-specific precision will be enforced
-- through validation triggers.

ALTER TABLE public.accounts
ALTER COLUMN balance TYPE NUMERIC;


ALTER TABLE public.transactions
ALTER COLUMN amount TYPE NUMERIC;


ALTER TABLE public.ledger_postings
ALTER COLUMN amount TYPE NUMERIC;


-- ============================================================
-- SECTION 8: REPLACE MONETARY VALUE CONSTRAINTS
-- ============================================================

-- Remove the original balance and amount constraints.

ALTER TABLE public.accounts
DROP CONSTRAINT accounts_balance_check;

ALTER TABLE public.transactions
DROP CONSTRAINT transactions_amount_check;

ALTER TABLE public.ledger_postings
DROP CONSTRAINT ledger_postings_amount_check;


-- Protect customer balances against negative values,
-- special numeric values and excessive monetary amounts.
--
-- The upper limit preserves our original capacity
-- of sixteen integer digits.

ALTER TABLE public.accounts

ADD CONSTRAINT valid_account_balance

CHECK (
    balance >= 0
    AND balance < 10000000000000000
    AND balance <> 'NaN'::NUMERIC
);


-- Require financial transaction amounts to be positive,
-- finite and within the supported monetary range.

ALTER TABLE public.transactions

ADD CONSTRAINT valid_transaction_amount

CHECK (
    amount > 0
    AND amount < 10000000000000000
    AND amount <> 'NaN'::NUMERIC
);


-- Apply equivalent monetary protections to ledger postings.

ALTER TABLE public.ledger_postings

ADD CONSTRAINT valid_ledger_posting_amount

CHECK (
    amount > 0
    AND amount < 10000000000000000
    AND amount <> 'NaN'::NUMERIC
);


-- ============================================================
-- SECTION 9: PROTECT CUSTOMER ACCOUNT CURRENCY
-- ============================================================

-- Prevent an existing customer account from changing
-- its currency after creation.
--
-- Changing GBP to USD must require a financial conversion,
-- not a simple UPDATE statement.

CREATE OR REPLACE FUNCTION public.protect_account_currency()

RETURNS TRIGGER
LANGUAGE plpgsql

AS $$

BEGIN

    -- Compare the existing and proposed currency values.
    IF NEW.currency IS DISTINCT FROM OLD.currency THEN

        RAISE EXCEPTION
            'Account currency cannot be changed after creation.'

        USING ERRCODE = '23514';

    END IF;

    -- Allow updates that preserve the original currency.
    RETURN NEW;

END;

$$;


-- Register the currency protection function.

CREATE TRIGGER enforce_account_currency_immutability

BEFORE UPDATE OF currency

ON public.accounts

FOR EACH ROW

EXECUTE FUNCTION public.protect_account_currency();


-- ============================================================
-- END OF MULTI-CURRENCY CONSTRAINT MIGRATION
-- ============================================================
