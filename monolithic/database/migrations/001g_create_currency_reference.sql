
-- ============================================================
-- PROJECT: FinTrans Architecture Lab
-- MIGRATION: 001g
-- MODULE: Multi-Currency Architecture
--
-- PURPOSE:
-- Create a central reference table for supported currencies
-- and their financial precision requirements.
-- ============================================================


-- ============================================================
-- SECTION 1: CREATE CURRENCY REFERENCE TABLE
-- ============================================================

CREATE TABLE public.currencies (

    -- Store the unique three-letter ISO currency code.
    code VARCHAR(3) PRIMARY KEY,

    -- Store the full currency name.
    name VARCHAR(100) NOT NULL,

    -- Store the currency's display symbol.
    symbol VARCHAR(10) NOT NULL,

    -- Store the number of permitted decimal places.
    decimal_places SMALLINT NOT NULL,

    -- Determine whether the currency is available
    -- for new financial operations.
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    -- Record when the currency was added.
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    -- Ensure currency codes contain exactly three
    -- uppercase alphabetical characters.
    CONSTRAINT valid_currency_code
        CHECK (code ~ '^[A-Z]{3}$'),

    -- Support currencies with zero to three decimal places.
    CONSTRAINT valid_currency_precision
        CHECK (decimal_places BETWEEN 0 AND 3)

);


-- ============================================================
-- SECTION 2: INSERT SUPPORTED CURRENCIES
-- ============================================================

-- Populate the reference table with our initial
-- eight supported international currencies.

INSERT INTO public.currencies (
    code,
    name,
    symbol,
    decimal_places
)

VALUES

    ('GBP', 'British Pound Sterling', '£', 2),

    ('USD', 'United States Dollar', '$', 2),

    ('EUR', 'Euro', '€', 2),

    ('NGN', 'Nigerian Naira', '₦', 2),

    ('CAD', 'Canadian Dollar', 'C$', 2),

    ('AUD', 'Australian Dollar', 'A$', 2),

    ('CHF', 'Swiss Franc', 'CHF', 2),

    ('JPY', 'Japanese Yen', '¥', 0);


-- ============================================================
-- SECTION 3: CURRENCY TABLE SECURITY
-- ============================================================

-- Remove unnecessary public access permissions.

REVOKE ALL PRIVILEGES
ON TABLE public.currencies
FROM PUBLIC;


-- Reset application permissions on the reference table.

REVOKE ALL PRIVILEGES
ON TABLE public.currencies
FROM fintrans_app;


-- Allow the application to retrieve supported currencies.
-- The application must not modify currency definitions.

GRANT SELECT
ON TABLE public.currencies
TO fintrans_app;


-- ============================================================
-- SECTION 4: TABLE DOCUMENTATION
-- ============================================================

-- Store documentation directly inside PostgreSQL.

COMMENT ON TABLE public.currencies IS
'Central reference table for supported FinTrans currencies.';

COMMENT ON COLUMN public.currencies.decimal_places IS
'Number of fractional digits permitted for this currency.';

COMMENT ON COLUMN public.currencies.is_active IS
'Determines availability for new financial operations.';


-- ============================================================
-- END OF CURRENCY REFERENCE MIGRATION
-- ============================================================
