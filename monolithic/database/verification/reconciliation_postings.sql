-- Use session-local projections so this verifier also works before migration 022.
DROP VIEW IF EXISTS pg_temp.fintrans_fx_customer_deltas;
DROP VIEW IF EXISTS pg_temp.fintrans_customer_postings;
DROP VIEW IF EXISTS pg_temp.fintrans_core_postings;
SELECT to_regclass('public.fx_postings') IS NOT NULL AS reconciles_fx \gset
\if :reconciles_fx
CREATE OR REPLACE TEMP VIEW fintrans_customer_postings AS
SELECT ledger_account_id, currency, entry_type::TEXT, amount FROM public.ledger_postings
UNION ALL
SELECT account_id, currency, side, amount FROM public.fx_postings;
\else
CREATE OR REPLACE TEMP VIEW fintrans_customer_postings AS
SELECT ledger_account_id, currency, entry_type::TEXT, amount FROM public.ledger_postings;
\endif
SELECT to_regclass('public.remittance_postings') IS NOT NULL AS reconciles_remittance \gset
\if :reconciles_remittance
CREATE OR REPLACE TEMP VIEW fintrans_customer_postings AS
SELECT ledger_account_id, currency, entry_type::TEXT, amount FROM public.ledger_postings
UNION ALL
SELECT account_id, currency, side, amount FROM public.fx_postings
UNION ALL
SELECT account_id, currency, side, amount FROM public.remittance_postings;
\endif
SELECT to_regclass('public.pay_postings') IS NOT NULL AS reconciles_pay \gset
\if :reconciles_pay
ALTER VIEW pg_temp.fintrans_customer_postings RENAME TO fintrans_core_postings;
CREATE TEMP VIEW fintrans_customer_postings AS
SELECT * FROM pg_temp.fintrans_core_postings
UNION ALL SELECT debit_account,currency,'debit',amount FROM public.pay_postings
UNION ALL SELECT credit_account,currency,'credit',amount FROM public.pay_postings;
\endif
\if :reconciles_fx
CREATE OR REPLACE TEMP VIEW fintrans_fx_customer_deltas AS
WITH all_amounts AS (
    SELECT ledger_account_id, entry_type, amount FROM pg_temp.fintrans_customer_postings
    UNION ALL
    SELECT ledger_account_id, CASE entry_type WHEN 'credit' THEN 'debit' ELSE 'credit' END, amount
    FROM public.ledger_postings
)
SELECT a.account_id, sum(CASE p.entry_type WHEN 'credit' THEN p.amount ELSE -p.amount END) AS delta
FROM all_amounts p JOIN public.ledger_accounts a ON a.id = p.ledger_account_id
WHERE a.account_scope = 'customer'
GROUP BY a.account_id;
\else
CREATE OR REPLACE TEMP VIEW fintrans_fx_customer_deltas AS
SELECT NULL::UUID AS account_id, NULL::NUMERIC AS delta WHERE FALSE;

CREATE OR REPLACE TEMP VIEW fintrans_customer_postings AS
SELECT ledger_account_id, currency, entry_type::TEXT, amount FROM public.ledger_postings;
\endif
