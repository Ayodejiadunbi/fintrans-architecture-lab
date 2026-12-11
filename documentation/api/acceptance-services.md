# Backend acceptance APIs

All routes require an authenticated session. Security and monetary routes use the current database identity and the configured MFA or PIN policy.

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

Set `AUTH_REQUIRE_MFA=true` to restrict password-only sessions to enrolment, session identity and logout endpoints. Set `AUTH_REQUIRE_TRANSACTION_PIN=true` to require PIN enrolment before protected money movement. Neither mode provisions factors automatically. The payment middleware adds bounded per-process throttling. Distributed enforcement remains planned.
