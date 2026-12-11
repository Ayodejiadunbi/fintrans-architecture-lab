-- Use session-local projections so this verifier also works before migration 022.
SELECT to_regclass('public.fx_postings') IS NOT NULL AS reconciles_fx \gset
\if :reconciles_fx
CREATE OR REPLACE TEMP VIEW fintrans_fx_customer_deltas AS
SELECT a.account_id, sum(CASE p.side WHEN 'credit' THEN p.amount ELSE -p.amount END) AS delta
FROM public.fx_postings p JOIN public.ledger_accounts a ON a.id = p.account_id
WHERE a.account_scope = 'customer'
GROUP BY a.account_id;

CREATE OR REPLACE TEMP VIEW fintrans_customer_postings AS
SELECT ledger_account_id, currency, entry_type::TEXT, amount FROM public.ledger_postings
UNION ALL
SELECT account_id, currency, side, amount FROM public.fx_postings;
\else
CREATE OR REPLACE TEMP VIEW fintrans_fx_customer_deltas AS
SELECT NULL::UUID AS account_id, NULL::NUMERIC AS delta WHERE FALSE;

CREATE OR REPLACE TEMP VIEW fintrans_customer_postings AS
SELECT ledger_account_id, currency, entry_type::TEXT, amount FROM public.ledger_postings;
\endif
