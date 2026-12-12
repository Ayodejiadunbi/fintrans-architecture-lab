# FinTrans Global Day 9 and Day 10 acceptance

**Date** 11 December 2026. **Scope** Isolated monolith and responsive web application. This is an engineering checkpoint. Production readiness, gateway parity and overall Day 10 acceptance remain open.

## Completed and verified

| Package | Verified outcome | Remaining acceptance |
|---|---|---|
| Day 9 dashboard and Banking | Approved designs and eight destinations preserved. Synthetic browser verification covers MFA enrolment, PIN setup, Savings account opening, Banking deposits, withdrawals, transfers, receipts, FX and internal Connect funding. | Complete product journey and actual gateway parity. |
| Day 9 welcome | Commits e7394b3 and 8210121 preserve deployable calendar, ordinary fallback and verified initial coverage. | Incremental sourced calendar coverage outside 13 jurisdictions. |
| Protected Pay | Existing browser evidence covers merchant reference, buyer suspension, independent review and distinct full-refund approval on the isolated monolith. | Broader merchant checkout and business acceptance. Independent delivery verification remains open. |
| Atomic split | Migration 047 and the API regression cover held and previously released payments, invalid amount and GBP precision, distinct approver, rollback at a regulated buyer credit, concurrent duplicate approval, partial receipt, payable attribution and net settlement. | Dedicated partial browser walkthrough and deployment-equivalent staff credentials. |
| Merchant-funded settled refund | Migration 048 and the API regression cover no balance changes on case opening, merchant authorisation, distinct review and approval, insufficient funds, an outgoing restriction, retry after eligible funding, concurrent replay and a linked refund receipt. | Browser approval workflow awaits the owner-designed Administration Portal. Verify all eligible channels, spend contention and full target permissions before deployment. |
| Monthly close and Savings | Synthetic 24-currency closing-cut test and written policy proposals. | Authoritative historical capture and independent reconciled control, scheduler, and owner approval. Automated sealing remains disabled. No server setting was changed. |

The prior four-role browser approval verification used fixture PIN mode. Day 10 backend acceptance likewise uses isolated privileged fixture opt-in. The customer browser exercises mandatory MFA and an actually configured transaction PIN in an isolated simulator. This does not establish production endpoint, network, provider, operator provisioning, or cross-architecture parity.

## Financial and security risks still open

- Complete end-to-end verification of merchant operations, protected business payments, split and settled-refund scenarios. Coverage used synthetic accounts, signed simulator callbacks and disposable databases.
- Validate release and refund enrolment, operator credentials, all regulatory hold transitions and genuine contention between a merchant refund and unrelated debit. Maintain the same locking and account-service boundary in both architectures.
- Establish authoritative capture of commit-ordered ledger history before Savings accrual or historical closing. Existing operation timestamps alone cannot prove real commit order.
- All eight approved applications remain in scope. Administration Portal changes are reserved for owner design approval.

## Unpublished sequence

Live remote develop was checked at `3617658c9fba5c99ba5bea76f8c5c6f40cee6bdb`. The complete local unpublished sequence is:

1. `1dc0c94` Enforce recovery and verify financial entry controls.
2. `ae1ffc1` Record security entry evidence and research decision gates.
3. `78b7155` Merge published design archive into local develop.
4. `d3b3d89` Enforce layered account freezes and reviewed release.
5. `9a421cd` Value account portfolios with published FX rates.
6. `da79c16` Connect approved dashboards and financial workflows.
7. `525e6d1` Record research approval and live frontend handover.
8. `e7394b3` Personalise greetings and deploy verified calendars independently.
9. `8210121` Package source-pinned calendar releases.

Existing and Day 10 worktree changes remain uncommitted. They include migrations 040–048, dashboard attribution and close intake, Pay and receipt routes, frontend workflows, reconciliation and acceptance tests, the close and Savings proposals, and continuity documentation. Review the portfolio/close, Pay accounting, and verification changes as separate packages. No publication or merge was attempted.

## Exact next work

Run a seeded merchant checkout and milestone payment through split and settled-refund cases on an independently approved operator workflow, then reconcile customer cash, protected holds, merchant payables and refund receipts. Extend the contention matrix across Banking, Connect and merchant refunded funds. Review the Savings terms and prospective close capture design separately before implementing either financial policy.

## Final Day 10 evidence

The combined customer browser rehearsal passed international remittance to JPY, external domestic-bank Connect funding, Cards issuance and freeze, and capture and dispute suspension for a protected merchant milestone. It rejected forged remittance and Connect callbacks and an incorrect Cards PIN. The valid Connect callback was replayed idempotently. The frontend passed 13 tests with two gateway skips and built successfully. The focused backend command ran `backend-acceptance.test.js` and `portfolio-close.test.mjs` and passed all three test entries. The final SQL reconciliation covered cash, all 24 currencies including ZMW, merchant split and settled-refund journals, remittance, Connect and 194 FX operations. The Pay financial approval interface remains subject to the owner's Day 11 portal design.

## Final acceptance decision

**The financial integrity gate passed in the isolated monolith. Full Day 10 acceptance remains open.** The approved Administration Portal integration is needed to verify merchant settlement, independent split resolution and settled-refund approval in a complete browser journey. Deployment-equivalent operator credentials and the actual microservices gateway are also pending. No approved frontend or commercial scope was removed.

| Application or shared surface | Day 9–10 status against the master specification | Work still in scope |
|---|---|---|
| FinTrans Banking | Browser verified for account opening, including the Savings account type, plus domestic cash operations, transfers and receipt download. | Approved Savings product terms, accrual, maturity and commercial controls. |
| FinTrans Connect | Browser verified for beneficiary entry, a GBP-to-JPY remittance, external simulated bank funding and internal funding. Other simulator variants and failure cases have API evidence. | Full mobile-money and wallet browser matrix, billers, recovery and commercial rails. |
| FinTrans Express | Approved destination and reusable remittance/FX services available. Product-specific professional workflow is outstanding. | Organisation onboarding, roles, maker/checker approvals and professional tracking. |
| FinTrans Global Finance | FX and current portfolio browser flows verified. Historical close safeguards and synthetic cutoff are API/unit verified. | Authoritative close capture, independent control and schedule; remaining product and commercial capabilities. |
| FinTrans Pay | Browser verified for protected checkout and suspension and the earlier fixture-mode full-refund path. Split, merchant settlement and settled refunds have API and reconciliation evidence. | Day 11 browser integration, shipper integration, mature merchant and developer workflows, recurring and international payments, chargebacks and advanced fraud. |
| FinTrans Cards | Browser verified issuance, wrong-PIN rejection and freeze. API verified funded checkout controls. | Reserve/capture lifecycle, device verification, disputes and physical/network lifecycle. |
| FinTrans Insights | Banking-derived spending dashboard and API budget/categorisation are implemented. | Wider financial categorisation, reporting and cross-architecture parity. |
| FinTrans AI | Curated simulated first-line assistance and Help Centre escalation implemented. | Approved contextual access and commercial governance/evaluation. |
| Shared security, Help and receipts | MFA, configured PIN, session and scoped recovery controls exercised. Core receipt and support workflows verified in selected browser/API cases. | Operator onboarding, target security rehearsal, full receipt and channel coverage, and approved staff interfaces. |

The race held the merchant account row until both real HTTP requests appeared in PostgreSQL's wait graph. It exercised both queue orders with exactly GBP 2 available. Refund-first posted one buyer credit and rejected the Banking debit. Debit-first posted one Banking withdrawal and left the refund outstanding without a buyer credit or refund receipt. Requests were retried and the winning withdrawal replay returned the original transaction. A regulatory restriction blocked both paths with balances unchanged. Existing split coverage proves atomic rollback of approval and release after a blocked recipient credit. The final reconciliation matched 1,570 integration and 1,139 rollback customer balances, all 24 active currencies including ZMW and 196 FX operations. No temporary rollback triggers remained.

The fresh PostgreSQL 17 replay started from the original base schema and reached migration 048, then passed API health, synthetic registration and mandatory MFA initiation. This was a Linux rehearsal of the Mac Docker instructions. The migrations were preserved. The bootstrap uses a fresh isolated container and the existing guard-required server port and owner. The existing PostgreSQL instance and server configuration files were unchanged.

The original nine unpublished commits are listed above. The financial backend is now in `2dcf426`; the customer frontend is in `2a993b9`. The demo and handover commit follows them. No prior worktree changes were dropped and nothing was pushed. [Mac runbook](../frontend/FINTRANS_MAC_CUSTOMER_RUNBOOK.md) · [Day 11 permission inventory](FINTRANS_DAY11_ADMIN_API_PERMISSION_INVENTORY.md)

## 12 December personal onboarding checkpoint

The isolated professional registration package adds migrations 050–052. The clean PostgreSQL replay reached 052. The frontend passed 14 tests with two gateway probes skipped and a successful production build. Two policy tests, one isolated Mailpit integration scenario and all six financial acceptance and related regression entries passed. The Mailpit scenario exercised direct registration denial, invalid details and weak passwords, challenge cooldown, expiry, five failures, cumulative delivery limits across drafts, concurrent one-time verification and pending eligibility. The Chromium scenario verified keyboard entry, back navigation, tab resumption, email/mobile challenges, MFA, weak PIN rejection, account-opening denial, scoped sign-in history, fresh-authorisation password change and session revocation. Twelve desktop/mobile captures passed the targeted automated accessibility scan. Final ledger reconciliation matched 1,582 integration and 1,139 rollback customer accounts across 24 currencies, plus 196 FX operations. No prior migration or ledger code changed.

Full Day 10 acceptance still requires owner Mac review. Business KYB, commercial contact and identity evidence, comprehensive compromised-password coverage, enrolled devices, passkeys/native biometrics, broader jurisdiction rules, operator alert and recovery workflows and gateway parity remain outstanding. [ADR](../architecture/decisions/ADR-007-verified-personal-registration.md)
