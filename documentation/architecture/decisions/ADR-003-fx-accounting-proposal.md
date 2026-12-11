# ADR-003 — FX accounting, quotation and settlement

## Status

The project owner approved prefunded simulated treasury, contributed capital, half-even rounding, total-debit allowances, and full original-fee refunds. Migrations 021 and 022 implement the quote and settlement design for the monolith.

## Existing constraints

The [journal consistency migration](../../../monolithic/database/migrations/001j_enforce_currency_aware_journals.sql) checks that each journal matches the transaction currency, clearing or customer accounts, and amount. The [system account classification](../../../monolithic/database/migrations/001k_classify_system_ledger_accounts.sql) permits one account per type and currency and already reserves an FX type. The [transaction service](../../../monolithic/src/services/transaction.service.js) rejects cross-currency domestic transfers. The regulatory service registry includes inactive `CURRENCY_EXCHANGE`.

## Proposed sequence

1. Introduce versioned rate sources and currency pairs with exact PostgreSQL numeric rates, effective times, provenance and a restricted administration path.
2. Store an owner-bound expiring quote with the rate version, source and destination amounts, currencies, fees and rounding rule. A conversion consumes a quote once under a row lock. An idempotent replay returns the original conversion.
3. Link two single-currency financial legs to the conversion. Each currency has its own balanced journal and clearing account. Complete both legs, both balance updates and allowance consumption within one PostgreSQL transaction in the shared financial boundary.
4. Reverse with linked compensation using the original executed amounts. Define liquidity and balance failure behaviour before making reversal available. Verify conservation in each currency and reconcile FX clearing separately from ordinary banking clearing.

## Approved accounting decisions

- Use explicitly prefunded simulated treasury accounts with balanced, currency-specific funding entries. A conversion locks the destination treasury liquidity and rejects insufficient funding. Each currency reconciles treasury funding and settlement to its own journals.
- Calculate using PostgreSQL NUMERIC and round-half-even at the destination currency precision. Preserve the unrounded amount and the signed rounding difference alongside the authoritative credit. An approved exception needs its own documented currency or corridor rule.
- Measure FX allowances on source total debit, including fees. Snapshot principal, fee, total debit and destination credit separately. Consume an allowance once with settlement. Reversal applies the existing rule that does not restore allowances automatically.

## Settlement journals and liquidity

| Event | Debit | Credit |
|---|---|---|
| Simulated treasury funding | Treasury asset | Simulated contributed capital |
| Source conversion | Source customer liability for principal plus fee | Source FX position for principal and source fee revenue for fee |
| Destination conversion | Destination FX position | Destination customer liability |
| Full reversal | Original credits, in their original currencies | Original debits, in their original currencies |

Assets have a normal debit balance. Customer liabilities, contributed capital and fee revenue have normal credit balances. FX positions use debit-normal asset accounts. A credit position is recorded and reconciled as a signed internal exposure, independently of spendable treasury liquidity.

FX journals share the chart of accounts and have their own strict validation. Each journal balances inside one currency. A fee-bearing source journal has three postings. The validator derives the exact accounts, sides and amounts from the immutable operation. Existing banking journals keep their original rules. One atomic settlement produces both FX journals, the balances, the single quote claim, the allowance movement and the notification.

Treasury funding begins at zero and requires an authorised, idempotent synthetic contribution. Each conversion releases the source principal into the source reserve and allocates the destination credit from the destination reserve. The funding entry changes simulated cash. An internal conversion changes reserve allocation and position balances. It leaves the recorded simulated cash unchanged. The destination reserve is locked and cannot become negative. Use equivalent synthetic contribution manifests in both architectures for dissertation runs.

Full reversals refund the exact source debit, collect the exact destination credit, and reverse the original fee revenue using the original journal values. They never replenish allowance. An unrecoverable destination balance or unavailable source reserve records an authorised exception for controlled resolution.

The signed rounding difference remains in the quote as evidence of the difference between exact and booked destination amounts. Only the booked destination credit is posted. Rounding differences receive no fee-revenue entry. Reconcile original-currency journals, liabilities, fee revenue, reserve movements and allowance independently. Functional-currency translation, valuation and profit reporting require separate rate-at-valuation policies and are outside this settlement package.

## Authorization trust boundary

The customer database role can execute controlled conversion and customer read routines. A separate FX administrator database login with the narrow `fintrans_fx_admin` role is required for rates, treasury funding and reversals. The API supplies the authenticated actor and the procedures check current role eligibility. Direct application-role writes to balances, reserves, operations and postings, and direct calls to the internal quote and allowance routines, are denied. The procedures trust the authenticated actor supplied by the API. A compromise of a service credential remains a service trust-boundary breach.
