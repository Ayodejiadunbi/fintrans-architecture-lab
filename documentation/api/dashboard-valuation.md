# Proposed authoritative dashboard contracts

These contracts are proposed and have no live routes. The existing dashboard may display original-currency balances, transaction activity and verified per-currency Insights summaries until the new read model is implemented. Use the same resource and validation semantics for monolith and microservices.

| Contract | Purpose |
|---|---|
| `GET /api/dashboard/portfolio?reporting_currency=GBP` | Return an ownership-scoped portfolio from a single consistent data cut with a reporting currency, valuation timestamp, source ledger watermark, original-currency balances and separate aggregates. |
| `GET/PUT /api/dashboard/preferences` | Read and set the customer's supported reporting currency. The portfolio's explicit reporting currency, if supplied, overrides this preference for that response. |
| `GET /api/dashboard/portfolio/change?reporting_currency=GBP&month=YYYY-MM` | Compare the current observation with a prior comparable observation and return signed cash flow and valuation components. |
| `GET /api/dashboard/spending?month=YYYY-MM` | Return verified outgoing spending grouped by category and currency, with period boundaries and applicable refunds. Internal transfers are excluded from spending. Any reporting-currency projection requires a separately identified rate basis. |

Return monetary amounts as decimal strings and rates with their currency pair, source/version and effective timestamp. Value through approved versioned rates at or before the observation. Specify the accepted direct/inverse and common-pivot rate paths and a maximum freshness threshold before implementation. If a required approved rate or consistent snapshot is unavailable, retain per-currency balances and return an explicit unavailable reason plus the missing currencies. Do not use a retail quote fee as a valuation rate. Use exact arithmetic and round at the reporting output boundary under the approved precision policy.

Return booked, available, protected and otherwise restricted money as distinct values with documented inclusion rules. A debit-restricted account can still have a booked balance, with zero available for new outgoing commitments. Attribute protected funds to their authorised beneficial owner and settlement state. Count a protected amount once even if it appears in a linked payment or escrow read model. A pending receivable is distinct from settled funds.

Use comparable end-of-period snapshots, a specified UTC cut and identical currency and account scope each period. With prior quantities `Q0`, current quantities `Q1` and corresponding rate vectors `R0` and `R1`, decompose portfolio change into quantity effect `(Q1-Q0) × R0` and rate effect `Q1 × (R1-R0)`, summed across currencies. Classify the quantity effect from balanced postings into deposits, withdrawals, spending, refunds, fees, internal transfer and conversion effects, or explicitly unexplained movements. Report the decomposition as a priced attribution convention. Grouped amounts and rounding residual must reconcile to the total. Return no percentage where the prior total is zero or comparable history is unavailable.

Parity tests should include same-currency-only and multi-currency portfolios, absent or stale rates, periods with only rate changes, net deposits, refunds, FX conversion, protected payment holds, freezes, period boundaries, exact precision, rounding residual and read-model lag. Verify each result from the authoritative ledger and rate versions.

## Implemented slice on 11 December 2026

The monolith exposes the current portfolio endpoint and reporting preferences. Migration 038 values active account balances from one PostgreSQL statement snapshot. It selects the latest published rate version valid at that instant, preferring direct pairs and using inverse pairs only when needed. It does not triangulate. Same-currency holdings use a rate of one. The response exposes the selected rate version, direction, publication time, expiry and overall observation time. Round to reporting-currency precision after aggregating. Missing rates on nonzero holdings prevent the affected aggregate.

The response distinguishes booked balance, available balance under outgoing-account restrictions, and the difference within the scoped account balances. Protected payment entitlement attribution and historical snapshots are still unavailable, so their fields return null. The proposed historical-change and expanded spending routes remain pending. Confirm how liable parties should see protected balances and approve the comparable historical snapshot cut before implementing those figures.

The frontend consumes the same HTTP routes through either architecture. `frontend/test/gateway-parity.test.mjs` accepts `FINTRANS_PARITY_ORIGIN` and a private synthetic MFA session in `FINTRANS_PARITY_TOKEN`. The contract probe checks unauthenticated denial and authorised account and valuation response shapes. Expand it with the same fixed ledger and rate fixtures on both architectures before claiming results, amounts or timings are equivalent.

## Attributable position and monthly close

Migration 040 extends `GET /api/dashboard/portfolio` with `attributable_total`, `protected_total`, `merchant_payable_total`, `pending_merchant_total` and per-currency restricted amounts. Booked and available totals remain distinct. Use the attributable total in the headline. Conditional amounts are informative only for merchants.

When a sealed previous close exists, `closing_position` exposes boundary and rate provenance. `historical_change` reports absolute and optional percentage change with `basis: portfolio_balance_change`. `history_status` distinguishes `missing_close`, `missing_rate` and `valued`. The movement classifier and automatic production close workflow are still open. [Accounting decision](../architecture/decisions/ADR-006-portfolio-attribution-and-closing-position.md)

### Isolated monthly-close rehearsal

The reconciliation runner in `monolithic/scripts/reconcile-portfolio-close.mjs` takes two JSON export paths. Each export carries a stable `source` identifier, the same exclusive UTC month `boundary` (for example `2026-12-01T00:00:00Z`) and a `customers` array. Each customer has a `user_id` and `positions` array with one entry per currency. Each entry contains `currency` and exact decimal strings for `booked`, `restricted`, `protected` and `merchant_payable`.

The runner canonicalises exact decimal values and compares all customer and currency rows before it opens the database connection. It records the SHA-256 of the canonical evidence and serialises imports by boundary using a PostgreSQL transaction lock. Matching retries are safe, a conflicting seal is rejected, and a failed row rolls back the entire batch. Run only against `fintrans_integration_test` as its owner using the repository's existing test environment variables and synthetic exports.

Source identifiers record provenance supplied by the caller. Operational scheduling and independent export provenance must be established before deployment. Historical ledger reconstruction, complete population checks, restriction history and attribution of changes to flows and exchange rates remain open. Never generate a historical closing position by copying today's balances.
