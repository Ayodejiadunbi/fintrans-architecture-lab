# Backend acceptance APIs

Protected routes require a current authenticated session. MFA is mandatory outside the designated enrolment and identity routes. Monetary and sensitive administration routes also require the transaction PIN.

| Surface | Method and path | Contract |
|---|---|---|
| Help Centre | GET `/api/support/channels` | Returns configured email, telephone and website values or null and identifies simulation. |
| FinTrans AI first line | POST `/api/support/assistant` | Accepts a curated topic ID. Returns read-only guidance or human escalation. |
| Cases | GET/POST `/api/support/cases` | Lists owned cases or opens a case. Optional Banking reference must belong to caller. |
| Case detail | GET `/api/support/cases/:id` | Scoped thread; agent notes remain private. |
| Case actions | POST `/api/support/cases/:id/actions` | Customer reply/reopen, authorised agent claim/reply/internal note/resolve. |
| Staff queue | GET `/api/support/queue` | Open unassigned cases and that agent's assigned cases. Active memberships are operator-provisioned. |
| Security Centre | GET `/api/security/sessions`, DELETE `/api/security/sessions/:id` | List active owned sessions or revoke one. Use `all` to revoke all owned sessions. |
| Insights | GET `/api/insights/monthly/:month` | UTC Banking outflows grouped by currency and category. Gross and same-period returned amounts are separate decimal strings. |
| Insights classification | PUT `/api/insights/categories/:transaction`, PUT `/api/insights/budgets` | Classify owned outflows or set a monthly per-currency/category budget. |
| Cards | GET/POST `/api/cards`, PATCH `/api/cards/:id` | List or create a simulated card, freeze, reactivate, close or update its daily limit. |
| Pay intents | GET/POST `/api/pay/intents`, GET `/api/pay/intents/:id` | Merchant-owned list and creation. Authenticated customer can view immutable checkout terms by reference. |
| Pay capture | POST `/api/pay/intents/:id/capture` | Owned account, optional bound simulated card, and UUID idempotency key. Credits a payable or hold. |
| Pay operations | GET `/api/pay/operations`, POST `/api/pay/operations/:id/actions` | Scoped payment history. Authenticated payer release, merchant refund or eligible settlement. |
| Pay receipts | GET `/api/receipts/:reference` | `FT-P-` capture and `FT-V-` refund receipts for the payer, including PDF. |

The designated isolated fixtures can exercise ledger behaviour using synthetic credentials without enrolling factors in every scenario. Outside those fixtures, financial actions require an enrolled PIN via `X-Transaction-Pin`. This includes Banking movement and reversal, FX pair/rate administration, treasury funding, FX conversion and reversal, remittance initiation, Connect funding creation and execution, card mutations and Pay capture and settlement actions. Signed provider callbacks use their dedicated verification path and database identity.

The recovery request and grant redemption endpoints are public entry points with throttling and uniform responses for unknown accounts. Approval uses an explicitly authorised operator database role. See the [approved simulated account recovery policy](../security/simulated-account-recovery.md).

## Emergency account freeze

`PUT /api/security/accounts/:id/freeze` requires an owned active account, a current MFA session and fresh TOTP. Send `frozen` and `otp`. The response has `customer_frozen` and `outgoing_blocked` booleans. An outgoing restriction returns HTTP 409 on attempted new debits. Eligible incoming credits, pending commitments and signed refunds keep their existing rules. Staff and regulatory restrictions use distinct private roles and cannot be lifted by the public API. [Approved policy and procedures](../audit/FINTRANS_ACCOUNT_FREEZE_PROPOSAL.md)
