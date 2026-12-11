# ADR-004 — Simulated remittance and Connect settlement

## Decision

The owner approved currency-specific remittance payables, explicitly prefunded payout reserves, full principal-and-fee refunds for confirmed payout failure, and external funding credits against a simulated provider settlement asset after authenticated confirmation.

## Posting model

| Event | Posting and reserve treatment |
|---|---|
| Payout prefunding | Debit currency-specific remittance treasury cash and credit simulated contributed capital. Increase the separate available payout reserve. |
| Remittance initiation | Debit source customer liability for principal and fee. Credit source remittance position and fee revenue. Debit destination remittance position and credit destination payable. Reserve the exact destination payout. Consume source-currency allowance on total debit. |
| Confirmed payout | Debit destination payable and credit the prefunded payout asset. The reserve was already reduced at initiation. |
| Confirmed failure | Reverse the original source and destination entries and return the exact destination reserve allocation. Refund original principal and fee. Preserve the allowance history. |
| Connect external funding | Reuse the authoritative Banking deposit and allowance controls, then reclassify its clearing debit to the currency-specific simulated provider asset in the same transaction. |
| Connect internal funding | Reuse ordinary Banking transfer controls and ledger postings between the customer's owned accounts. Record one transaction per intent. |

Separate payout reserves prevent FX reserve allocations from becoming spendable provider cash. Each journal balances within its currency and its expected accounts and amounts are checked from immutable event records. The existing Banking and FX rules remain in force. Remittance rounding uses the established FX half-even function and the captured rate version. Currency valuation and post-payout disputes require separate policy.

## Trust boundary

Customer routes use authenticated ownership and regulated corridor or method eligibility. The simulator event endpoint validates its channel-specific signature, freshness and expected payload. A separate confirmation login can submit controlled events. The ordinary application role cannot insert provider events or post directly to balances. The API and the simulator signing process are trusted components within the simulation.

## Evidence

See [verification instructions](../../testing/days-7-8-verification.md) and [the progress record](../../../PROJECT_PROGRESS.md). The payout, funding and recovery designs are simulation-only.
