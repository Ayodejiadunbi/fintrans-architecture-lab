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
