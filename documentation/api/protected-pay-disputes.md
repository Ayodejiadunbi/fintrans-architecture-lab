# Simulated protected FinTrans Pay disputes

The owner approved immediate suspension when an authenticated buyer or merchant opens a dispute on a protected purchase or milestone. An authorised independent reviewer records the proposed outcome. A different authorised operator approves the financial resolution. This workflow applies before terminal settlement or refund.

| Route | Authority | Input |
|---|---|---|
| `POST /api/pay/operations/{id}/dispute/open` | Authenticated buyer or merchant | Empty JSON object |
| `POST /api/pay/operations/{id}/dispute/review` | Active administrator explicitly assigned as reviewer, independent of both parties | `outcome` is `release` or `refund` |
| `POST /api/pay/operations/{id}/dispute/approve` | Active administrator explicitly assigned as approver, distinct from the reviewer and both parties | Empty JSON object and `X-Transaction-Pin` |

Successful calls return HTTP 204. Unavailable and unauthorised operations return HTTP 404. Conflicts return HTTP 409. The existing financial authentication policy applies to approval.

Migration 043 assigns dispute powers through a private, owner-provisioned authority table. Opening a dispute locks the same payment row as a financial action. The database posting guard holds release, refund and settlement until the independent review is approved. A successful refund posts through the existing refund path. A release posts through the existing protected release path or, when the release was already posted, lifts the suspension so the merchant can settle under the existing eligibility checks. Opening a dispute preserves the original hold or payable. Decisions, financial entries and notifications commit together. The dispute audit records the actual operator alongside the existing financial action record for the buyer or merchant.

Apply migration 043 only to an authorised disposable fixture. The verified scope is the simulated monolith API and database rules. Migration 044 adds participant-scoped dispute status to the workspace. The frontend lets eligible participants confirm dispute opening and hides ordinary financial actions during suspension. Evidence intake, the operator queue, staged target deployment, dispute-specific browser acceptance and gateway parity remain open. Post-settlement disputes and chargebacks remain separate requirements.

## Shipment evidence and operator queues

The 045 migration adds `POST /api/pay/operations/{id}/shipment-evidence` with a short alphanumeric reference. The authenticated merchant can submit this reference for an owned protected payment. The reference is immutable, identical retries are idempotent, and new submissions close when a review or terminal action is recorded. This is a merchant assertion. Carrier authentication and uploaded evidence remain outstanding. `GET /api/pay/disputes/queue` returns up to 50 cases requiring the explicitly assigned reviewer's or approver's action. It excludes cases in which the operator is a participant. Approval retains the transaction PIN checkpoint.

## Settled cases and the approved split policy

Migration 046 adds `POST /api/pay/operations/{id}/settled-case`. Either authenticated participant may open a case on a settled protected payment. Opening is idempotent, records the actor, notifies both parties and has no ledger effects.

The owner approved one final split of unsettled principal between buyer refund and merchant release. The remaining implementation must store exact currency amounts in the immutable review, tie approval to that review, and prove their sum equals the captured principal under the same payment lock. From a protected hold, debit the hold for the whole principal and credit the two entitlements. Where release has already posted and settlement has not, debit the unpaid merchant entitlement for the refund and retain only the approved merchant share. Settlement then debits that share only. Preserve the capture allowance and link refund and settlement receipts to their exact respective postings. Reconcile both components and verify fraud, eligibility, restrictions and retry behaviour before acceptance.

A later post-settlement refund requires an explicitly authorised debit from a funded merchant account and an equal buyer credit. It requires a separate audited, dual-controlled workflow with eligibility and shared ledger checks. Insufficient funding leaves the case unresolved and must not create an unfunded buyer credit. This refund path remains unimplemented.

## Day 10 posting paths

Migration 047 allows review outcome `split` with an exact `refund_amount`. The immutable review fixes the buyer amount and the residual merchant amount. Approval locks the payment and the buyer account. It creates any required release, the partial refund and the approval in one transaction. The historical release entry retains its captured value and the compensating posting removes the buyer share from merchant payable. The merchant settlement and portfolio display use the remainder. The buyer gets an `FT-V-` receipt for the actual partial credit. Existing capture and full-refund receipts retain their semantics. An ineligible buyer credit rolls back the linked release and approval.

Migration 048 adds `POST /api/pay/operations/{id}/settled-refund/{authorise,review,approve}`. The merchant authorises the **entire actual settled amount** using the original payout account and transaction PIN. A designated reviewer and different designated approver act independently. The approver uses the transaction PIN. The API records an immutable approval with status `outstanding` when eligible merchant cash is insufficient. An authorised retry may post after funding becomes available. The ledger debits only the eligible merchant account and credits the original eligible buyer account in one transaction. Receipt `FT-W-` exists only after posting and does not change any earlier `FT-V-` receipt. Merchant outgoing restrictions, recipient regulatory restrictions, ownership, currency and account status are checked before a debit. No institutional advances or automatic partial refunds apply.
