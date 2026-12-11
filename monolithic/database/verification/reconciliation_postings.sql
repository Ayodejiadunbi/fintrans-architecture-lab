-- Use session-local projections so this verifier also works before migration 022.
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
