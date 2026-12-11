# FinTrans Banking Savings accounting proposal

**Status** Proposed for owner approval. Existing Savings account opening and navigation can be used for the simulator. Implement interest-bearing movements only after approval of this proposal and the outstanding terms below.

## Product terms

| Product | Access and funding | Accrual and posting | Maturity |
|---|---|---|---|
| Flexible Savings | Eligible funds can be transferred in or out through Banking, subject to ordinary ownership, restrictions and transaction limits. | Daily accrual at the effective versioned rate and monthly posting. | Open-ended. Closing treatment for unposted interest requires approval. |
| Fixed-Term Savings | Fund the principal at opening, lock its rate and maturity from the signed term version, and represent the outbound restriction under the ledger lock. | Daily accrual at the booked rate and one posting at maturity. | Post interest, then settle principal and posted interest to the owned, eligible same-currency nominated account. Use one idempotent maturity workflow. |
| Goal-Based Savings | Maintain customer-controlled target amount and date. Transfers and ordinary controls follow Flexible Savings. | Daily accrual and monthly posting. | Reaching a goal changes progress only. Automatic payout requires a separate authorised rule. |

Proposed early withdrawal policy for Fixed-Term Savings is to deny routine withdrawals before maturity and refer exceptional requests to a documented owner-approved policy. Decide the notice period, permitted exceptions, partial breaks, principal treatment, and interest forfeiture or penalty before exposing an override. Do not auto-renew by default. On maturity where regulatory eligibility prevents a credit or transfer, retain funds in their current attributed position, flag the obligation for review, and retry safely after authorised clearance. Separate the customer's money from the institutional interest reserve throughout.

## Daily calculation

Use an exclusive UTC end-of-day cut for the simulator, aligned with monthly close. Store the product term version, account and currency, accrual day, balance evidence reference, rate version and annual decimal rate, and exact daily result. Compute daily interest as eligible posted closing principal × annual rate ÷ 365. Use 365 on leap days under Actual/365 Fixed. Propose storing accrual as high-precision PostgreSQL NUMERIC and explicitly selecting precision after bounding balances, rate inputs and cumulative residuals. Do not use binary floats.

Version rates by product, currency and effective interval. Apply changes prospectively and reject overlapping active versions. A fixed-term account references its booked rate for its agreed term. Corrections use compensating records and preserve the original rate and accrual evidence. Freeze accrual inputs by authoritative historical entitlement at the day boundary. Configure which funds remain eligible to earn interest when restricted, and route blocked postings to exception review.

Accrual does not compound within an unposted period under this proposal. For Flexible and Goal-Based Savings, posted interest becomes eligible principal from the next applicable closing cut. Fixed-Term Savings has no interim compounding unless explicitly approved in its terms. Posting sums exact accepted accrual records and rounds once to the currency minor-unit precision using half-even. Keep the difference explicitly attributable to the exact entitlement. Approve whether residuals carry forward, and how to clear them at closure or maturity.

## Funding and ledger treatment

Maintain a prefunded institutional reserve for each supported Savings currency. Separately measure accrued obligations and available prefunding. If funding is insufficient, retain the accrued customer obligation, raise an audited exception, and retry after replenishment. Never partially post or create a negative institutional reserve by default. Run payments and reconciliation through the authoritative financial service. Example amounts below are illustrative posting totals and imply no commercial rate.

| Event | Debit | Credit |
|---|---|---|
| Fund a GBP Savings interest reserve from available institutional cash | Dedicated interest reserve asset £1,000.00 | Institutional cash asset £1,000.00 |
| Recognise GBP interest earned in the period | Interest expense £3.24 | Accrued interest payable £3.24 |
| Capitalise payable into Savings | Accrued interest payable £3.24 | Customer Savings deposit liability £3.24 |
| Reclassify the corresponding internal asset backing | Customer funds backing asset £3.24 | Interest reserve asset £3.24 |
| Transfer matured funds to another owned GBP account | Customer Savings deposit liability £103.24 | Customer Banking deposit liability £103.24 |

The journal for capitalisation and any necessary backing reclassification is atomic. Map reserve assets and customer backing to the actual simulator chart of accounts before implementing. Use reconciled minor-unit journal amounts and a high-precision accrual subledger. Reconcile the accrual subledger to posted interest, outstanding payable and recorded rounding differences.

## Jobs, verification and approval

Use unique database keys for account and accrual day, and account and posting period or fixed-term maturity. Acquire account locks consistently with the authoritative ledger and lock the currency funding reserve before checking availability. Persist journal linkage, outcome and audit evidence atomically. Design restart and catch-up to determine covered periods from durable records. Ensure a customer cannot create an entitlement twice by retrying a command, changing product terms or reopening a closed account.

Test 24-currency precision policy, leap-day convention, rates on effective boundaries, closing-cut ties, late recovery, concurrent withdrawal and maturity, insufficient prefunding, restrictions, journal reversal, idempotency, and reserve and liability reconciliation. Verify identical outcomes against both actual architectures when available.

Owner approval is required for eligible and frozen-balance treatment, exact day and maturity cut, early access, rounding residuals, compounding, funding and shortfall escalation, and close or payout behaviour. Commercial rates and customer terms remain unset.
