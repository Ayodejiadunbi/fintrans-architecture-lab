# Administration Portal API and permissions

Use the `/api/admin` prefix. A staff bearer is required except for staff sign-in. Staff and customer tokens are separate. All responses from this namespace use `Cache-Control: no-store`.

| Surface | Method and path | Authorisation |
|---|---|---|
| Staff sign-in | POST `/session` with `email`, `password`, `otp` | Staff credentials and a valid unused six-digit factor. Returns 201 with `token`. |
| Identity and sign-out | GET or DELETE `/session` | Own live staff session. Identity returns role title and permission codes. DELETE returns 204. |
| Fresh authentication | POST `/session/step-up` with `otp` | Own live session and unused factor. Returns 204. |
| Customer and transaction reads | GET `/customers`, `/customers/{id}`, `/transactions`, `/transactions/{id}` | `customers.read` or `transactions.read`, respectively. Detail returns `{ record }`. |
| Record search | GET `/search?q=…` | Live staff session. Only returns records from collections the caller can read. |
| Read-only operational lists | GET `/compliance`, `/remittance`, `/fx`, `/payments`, `/cards`, `/disputes`, `/support`, `/treasury`, `/audit`, `/staff`, `/suspensions` | The corresponding collection permission from the role matrix. Both staff lists use `staff.read`. |
| Executive counts | GET `/metrics` | `metrics.read`. Returns 30-day totals and completed Banking counts by UTC day. |
| Health | GET `/health` | `health.read`. A successful request establishes API and database availability. |
| Suspension request or decision | POST `/suspensions` with `target` UUID and `reason`, or POST `/suspensions/{id}/approve` | Separate `staff.suspension.request` and `staff.suspension.approve` permissions, five-minute factor freshness, independent identities and valid state. Returns request ID. |

Lists accept optional `page` from 1 to 999 and return `{ items, more }` in pages of 25. Financial amounts remain decimal strings from PostgreSQL. Search returns up to 10 customer name matches and 10 exact transaction-reference matches. Common responses are 400 for invalid input, 401 for missing or expired sessions, 403 for denied access or a missing fresh factor, 404 for unavailable resources, 409 for state conflicts, 429 for throttling and 503 for staff service failure. Use the correlation header in support and monitoring.

## Role matrix

| Role | Initial grants |
|---|---|
| Super Administrator | Staff directory, suspension requests, staff audit, health |
| Executive Management | Aggregate metrics, health |
| Financial Operations Officer | Minimised customer and Banking records, Connect/remittance, Pay and cards operations |
| Treasury Officer | Banking records, FX operations and reserves, health |
| Compliance Officer | Minimised customer and pending KYC records |
| Fraud Analyst | Banking records and staff audit |
| Dispute Officer | Read-only protected disputes and settled-case intake |
| Senior Approver | Staff directory, independent staff suspension approval, read-only disputes |
| Customer Support Officer | Minimised support queue |
| Security Administrator | Staff directory and suspension requests, staff audit |
| Auditor | Staff audit |
| DevOps Engineer | Health |

The role definitions reside in migrations 054–055. A Super Administrator does not inherit all permissions and has no power to bypass a workflow. Operator registration, role changes and recovery are unavailable from the browser. Only the isolated provisioning procedure can create synthetic staff. The staff-facing queues are read-only except for staff suspension.

## Traceability

| Area | Delivered | Open |
|---|---|---|
| Operations and Banking | Scoped records, case links, search, pagination and metadata | Account history, freezes, Savings and reversals |
| Executive and Insights | Database-derived customer growth and Banking transaction counts | Revenue, product adoption, portfolio and reconciliation reporting |
| Connect and Express | Remittance status list | Express-specific operations, payout, funding and refund controls |
| Global Finance and Treasury | FX operation data and per-currency reserves | Rates, quote and funding actions, reconciliation evidence and discrepancies |
| Payments and disputes | Captures and protected or settled case metadata | Merchant management, authorised reviewer/approver execution, settlement and refund browser acceptance |
| Cards | Masked operational status and limits | Authorisation and settlement workflow |
| Compliance and Risk | Pending KYC record view | Review decisions, KYB, AML, fraud investigation and restriction cases |
| Support and AI | Minimal support queue metadata | Case assignment/actions, oversight and escalation monitoring |
| Staff and Security | Authentication, sessions, scoped audit, permissioned suspension | Privilege changes, staff recovery, production factor enrollment and broader audit |
| Monitoring and Settings | API/database checks | Metrics collector, latency, error rate and change control |

[Architecture and threat model](../architecture/decisions/ADR-008-administration-boundary.md) · [Legacy operator capability inventory](../audit/FINTRANS_DAY11_ADMIN_API_PERMISSION_INVENTORY.md)

## Phase 2 operations

| Surface | Permission and effect |
|---|---|
| GET `/disputes/{id}` | `disputes.read`. Returns minimised case, settlement and shipment-reference metadata for a disputed operation. |
| GET `/payments/{id}`, `/merchants` | `payments.read`. Returns settlement and capture metadata or merchant directory fields. Merchant settlement execution still uses the merchant's existing route and PIN. |
| POST `/disputes/{id}/protected/review` | `pay.dispute.review`, owner-assigned reviewer, fresh staff MFA. Body `{ outcome, refund_amount? }`. Outcomes are `release`, `refund`, and `split`. For split, the refund amount is an exact decimal string. |
| POST `/disputes/{id}/protected/approve` | `pay.dispute.approve`, owner-assigned independent approver and fresh staff MFA. Uses the recorded reviewer decision and existing atomic split logic. |
| POST `/disputes/{id}/settled/review` and `/settled/approve` | Same separate Pay permissions and fresh MFA. Merchant authorisation must already exist. Approval returns `outstanding` for insufficient eligible funds or `refunded` when posted. Only the original reviewer or original approver can replay their completed step as allowed by the existing Pay engine. |
| GET `/onboarding-queue` | `onboarding.propose`. Pending simulated onboarding and minimised jurisdiction indicators. |
| GET or POST `/reviews/onboarding`, POST `/reviews/onboarding/{id}/decision` | Compliance can propose a simulated decision referencing evidence. Senior Approver can independently accept or reject it with fresh MFA. The result is administrative history. It does not grant KYC/AML status, regulatory permission or account opening. |
| GET or POST `/reviews/reversal`, POST `/reviews/reversal/{id}/decision` | Operations can request investigation of a completed Banking transaction. Senior Approver can independently accept or reject. Execution continues through the existing financial reversal contract. |
| GET `/pay-reconciliation` | `treasury.read`. Counts and compares existing Pay postings to expected account legs and amounts by currency. It supplements the independent full reconciliation scripts and does not repair records. |
| GET `/fraud-intake` | `fraud.read`. Minimised fraud intake from the existing support system. Staff claim, chat and financial decisions use their separate authority models. |

Review intake accepts `{ target, evidence, answer }` with UUID target and synthetic evidence reference. Decisions accept `{ answer }`, either `accept` or `reject`. The staff scopes emit audit records while accounting functions remain the sources of financial truth. Accord onboarding contacts and financial eligibility use separate checks. The admin browser receives no customer secrets, participant accounts or financial actor IDs.

[Named Pay authority ADR](../architecture/decisions/ADR-009-named-pay-staff-authority.md)
