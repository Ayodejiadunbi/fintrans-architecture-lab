# ADR-003 — FX accounting and quote proposal

## Status

Treasury, rounding and allowance direction approved by the project owner on 11 December 2026. Rate and quote implementation is the first package. Ledger integration has a separate design gate.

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

## Ledger design gate

The current ledger recognises deposits, withdrawals and domestic transfers, with mandatory journals validated against those transaction types. The current limit engine derives a service from those same types. FX needs an explicit conversion identity and FX-aware leg validation with one source-currency allowance event. Routing a conversion through deposit and withdrawal semantics would misclassify the legs and allowance.

The conversion design must specify the simulated funding offset account and source of opening funds, the fee account and fee-refund rule, and the valuation basis for translating treasury exposures. Preserve the rounding difference as quote evidence. Any separate posting for that difference requires an approved accounting treatment and a currency in which it can be posted at the supported precision. Establish these rules before introducing FX settlement or reversal postings.

### Proposed posting treatment for review

Existing system ledger accounts are restricted to assets. Each completed transaction has one journal with one debit and one credit. A fee retained as revenue therefore cannot fit inside the principal journal or be represented accurately as a treasury asset. A funding credit likewise needs an explicit offset outside the current asset-only system account taxonomy.

| Event | Debit | Credit |
|---|---|---|
| Simulated treasury funding | FX treasury asset in the funded currency | Simulated contributed capital in the same currency |
| Source principal | Source customer liability | Source FX position |
| Destination credit | Destination FX position | Destination customer liability |
| Source fee | Source customer liability | Source fee revenue |

The FX position accounts represent internal currency exposures. A separate reserve record tracks how much funded treasury liquidity remains available for conversion. Allocating liquidity to back the destination customer credit reduces that reserve. Surrendering a source customer balance releases its backing to the source reserve. The internal conversion leaves simulated cash unchanged. Reconcile treasury funding, outstanding customer liabilities, position balances and reserve movements independently. Prove the proposed chart with a funded opening balance, a conversion and its reversal before implementation. Fee-bearing conversions need an additional linked journal. Zero-fee conversions need only their two principal journals. The transaction-limit record would reference the conversion once and capture the combined source debit.

The project owner must confirm the simulated funding offset and whether a reversal refunds the fee. The next design step is to reconcile the posting signs and liquidity inventory model against the expected opening and closing trial balances.
