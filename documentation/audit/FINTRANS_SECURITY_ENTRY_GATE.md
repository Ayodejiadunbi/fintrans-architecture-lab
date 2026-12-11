# Security entry gate and handover

11 December 2026. The local technical verification gate for the named monolith workflows passed. Deployment entry remains open pending approved SCRAM/TLS rollout, an operational log collector and alert verification, and validated proxy addressing and throttle-bucket maintenance. Frontend requires the approved reference images and screen scope. Architectural decomposition and formal experiments require owner approval of the research baseline.

| Gate | Evidence and disposition |
|---|---|
| Identity and role boundaries | Reviewed every registered route. Mandatory MFA and transaction PIN, session expiry and revocation, reviewed recovery, administrative permissions and named foreign-object denials passed. Checkout terms are deliberately visible to authenticated customers with a reference. Approved recovery, signed provider and FX administration roles and database boundaries remain separate. |
| Shared throttling and denial monitoring | Nine parallel database requests against one account budget yielded eight admissions. The API rejected the next request against the same budget with HTTP 429 and emitted redacted 429 and 401 events. The app role could not read the counters. No collector or external alert was configured in the verification environment. |
| Shared monetary authority | Seven API races covered Banking/FX, Banking/Remittance, Banking/Pay, Banking/Cards, FX/Remittance, account-funded Pay/card-funded Pay, and all five contenders. Each began with GBP 6.25 and attempted GBP 4.25 per contender. Exactly one debit persisted, losers received HTTP 409, the source ended at GBP 2.00, and replay returned the committed operation. Pay captures use the same settlement routine whether funded by card or account. The Pay fixture used protected holds. |
| Financial reconciliation | Reconciled 927 integration and 1,121 rollback customer balances, with six system assertions per database across 24 currencies, including ZMW. Reconciled FX (91 operations), Pay holds and allowances, Remittance payouts and reserves, Connect settlement, and 1,187 completed original Banking operations with 2,112 daily/monthly usage rows. Isolated fault injection and inactive-currency verification left zero test rollback triggers and ZMW active. |
| SCRAM and TLS | Prior isolated PostgreSQL SCRAM rehearsal verified five identities. Separate TLS test negotiated TLS 1.3 with the application pool, rejected plaintext and an untrusted CA and required a CA when TLS was mandatory. The owner's PostgreSQL configuration remains untouched. A target-environment DNS and per-role connection rehearsal is still required. |

## Regression comparison

The earlier 112-pass acceptance run and the 108-pass security run contained the same 116 named tests. The earlier run used the rollback database with fault triggers enabled. It skipped the two inactive-ZMW procedures and the opt-in backend acceptance and Day 7–8 fixtures. The 108-pass integration run enabled those two opt-in fixtures, while skipping six fault-only cases plus the same two inactive-ZMW cases. The four-pass difference is a change in fixture selection. Named-test comparison found zero removed cases. The entry suite added one shared-budget and monitoring test, bringing the integration run to **117 tests, 109 passed, eight skipped, zero failed**.

Executed from `monolithic/` with private test configuration:

- `node --test --test-concurrency=1` with isolated integration credentials and the acceptance, Day 7–8, FX and security entry opt-ins.
- `node --test --test-concurrency=1 tests/integration/{day7-foundations,security-entry}.test.js` passed both tests after moving the payout-liquidity denial to an unfunded CHF fixture so repeated JPY prefunding cannot weaken it.
- `node --test --test-name-pattern='failure rolls back' tests/integration/financial-transactions.test.js` passed all six rollback cases with the controlled trigger fixtures.
- `node --test --test-name-pattern='Inactive currency transaction restrictions' tests/integration/financial-transactions.test.js` prepared the rollback fixture. The verify phase with `--test-name-pattern='inactive currenc|Inactive currency'` passed both skipped ZMW cases and the cleanup restored ZMW.
- PostgreSQL owner verification ran `reconcile_customer_accounts.sql` and `verify_system_reconciliation.sql` in both databases, `verify_fx_settlement.sql`, `verify_merchant_settlement.sql` and `verify_remittance_and_connect.sql` in integration, and `verify_settled_transaction_limits.sql` in rollback.
- JavaScript syntax, OpenAPI JSON and Git whitespace validation passed. Existing applied migration source files were preserved. Migration 036 applied in both disposable databases.

Private raw logs, rehearsal scripts and checksums are in `/workspace/.fintrans-evidence/security-entry/`. Earlier diagnostics are retained separately within the same directory. A failed inactive preparation was corrected by using a new file inside a private temporary directory. A fixture run initially used an ineligible merchant, then a disabled CHF corridor. Both setup issues were corrected before final verification.

## Remaining backend work and research dependency

Remaining simulated backend effort is provisionally **21–37 focused human engineering days**. This retains the previous settlement lifecycle (7–12), Express/Connect/Banking (5–9), read models and support (4–7), and cross-cutting acceptance (4–7) estimates. The remaining entry-related backend allocation is 1–2 days for a target-environment security rehearsal. The estimate excludes frontend, microservice parity, cloud infrastructure and commercial integrations. It does not predict Codex wall-clock time.

Consolidate (1) Express organisations, Banking controls and Connect billers around shared entitlement and ledger services, (2) Pay and Cards lifecycle and disputes around the existing settlement state machine, and (3) Insights, Help Centre, AI and receipts around safe projections and notifications. For frontend entry, close the security deployment tasks and reconcile the API contract for the initial screen workflow. Preserve product-dependent requirements for screens that require unfinished services. The complete matrix remains authoritative.

The next technical task is to run a target-environment rehearsal of TLS/SCRAM, the log collection and denial alert path, proxy handling, and throttle cleanup once an isolated target is agreed. In parallel the owner can approve the Banking core experiment and decide whether to add a separately reported integrated workload. The provisional 29 December parity decision is at risk until approval, environment and parity evidence are in place.

[Route review](FINTRANS_ROUTE_AUTHORISATION_REVIEW.md) · [Feature matrix](FINTRANS_FEATURE_COMPLETENESS_MATRIX.md) · [Frontend checklist](FINTRANS_FRONTEND_ENTRY_CHECKLIST.md) · [Full research proposal](FINTRANS_RESEARCH_BASELINE_PROPOSAL.md)
