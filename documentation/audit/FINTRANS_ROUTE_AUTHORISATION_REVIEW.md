# Monolith route authorisation review

Review date 11 December 2026. Paths are relative to `/api` except the home route. Protected routes derive their actor from the validated token and active database session and require MFA. The enrolment exceptions are listed explicitly. Staff roles come from the database. Fixture bypass is scoped to the named disposable databases with the explicit flag outside production. The table distinguishes policy review from exhaustive negative testing.

| Routes | Boundary checked |
|---|---|
| `GET /` (root), `GET /health` | Intentionally public liveness/readiness. Generic response, with database failure details restricted to redacted server logging. |
| `POST /auth/register`, `/auth/login` | Public. Registration creates customer identity only. Login checks active account, password and enrolled authenticator. Shared per-IP and account budgets apply as appropriate. |
| `POST /auth/recovery/requests`, `/auth/password/reset`, `/auth/mfa/recover` | Public under distinct request and redemption budgets. Generic response for known and unknown recovery request emails. Redemption requires the reviewed type-specific grant bound to the account. MFA recovery also verifies the password. The application role cannot approve. |
| `GET /auth/me`, `POST /auth/logout`, `/auth/mfa/enrollment`, `/auth/mfa/enrollment/confirm` | Enrolment-only sessions may use these self-service endpoints. Enrolment requires password reauthentication. Confirmation binds the TOTP proof and session. Logout revokes only caller's session. |
| `POST /auth/transaction-pin` | Fully authenticated customer, password reauthentication and fresh enrolled TOTP. Scoped to the caller. |
| `GET /security/sessions`, `DELETE /security/sessions/:id` | Caller-owned listing and revocation. The `all` alias affects only the caller. Foreign and absent session deletion produce the same result. |
| `POST /accounts`, `GET /accounts`, `/accounts/:id`, `/accounts/:id/balance` | Account created for the caller. Every account read scopes the query by caller and, where supplied, account ID. |
| `GET /transactions`, `/transactions/:id` | Caller must own an account participating in the transaction. |
| `POST /transactions/deposit`, `/withdrawal`, `/transfer`, `/:transactionId/reverse` under `/transactions` | PIN. Deposit and withdrawal require an owned account. Transfer requires an owned source and a legitimate recipient and discloses no recipient balance. Reversal requires a live administrator and delegates to the audited ledger boundary. |
| `GET /fx/pairs` | Authenticated active FX pair catalogue. |
| `PUT /fx/pairs`, `POST /fx/pairs/:id/rates`, `GET /fx/treasury`, `POST /fx/treasury/funding`, `/fx/conversions/:id/reversals` | Dedicated database login and active administrator check. Mutations require PIN. |
| `POST /fx/quotes`, `GET /fx/quotes/:id`, `GET /fx/operations`, `/fx/operations/:id`, `POST /fx/conversions` | Quotes and operation views scoped to the actor. Conversion requires a PIN, an owned quote and both owned accounts. |
| `GET/POST /remittance/beneficiaries`, `DELETE /remittance/beneficiaries/:id`, `GET /remittance/corridors` | Beneficiaries scoped to the owner. Corridor catalogue applies caller regulatory eligibility. |
| `POST /remittance/quotes`, `GET /remittance/quotes/:id`, `GET/POST /remittance/transfers`, `GET /remittance/transfers/:id`, `POST /remittance/treasury/funding` | Quote and transfer scope is the customer, with owned source and PIN for initiation. Treasury funding requires PIN and active administrator through the dedicated database login. |
| `POST /connect/funding-intents`, `GET /connect/funding-intents/:id`, `POST /connect/funding-intents/:id/execute` | Caller owns the intent and applicable accounts. Both creation and execution require PIN. |
| `POST /connect/simulator/:method/events`, `/connect/simulator/remittance/:method/events` | Signed simulator callbacks. HMAC scope and freshness checked before calling the dedicated provider database role. Event binding and replay enforced in PostgreSQL. |
| `GET /receipts/:reference` | Participant scope is checked for both JSON and PDF. Reference alone confers no authority. |
| `GET /notifications`, `/notifications/unread-count`, `PATCH /notifications/:notificationId/read` | Authenticated customer's notification rows only. |
| `GET /insights/monthly/:month`, `PUT /insights/categories/:transaction`, `PUT /insights/budgets` | Actor-bound summaries and budgets. Classification requires a transaction owned by the caller. |
| `GET/POST /cards`, `PATCH /cards/:id` | Owner-scoped cards and source account. Creation and mutations require PIN. |
| `GET/POST /pay/intents`, `GET /pay/intents/:id` | Merchant-owned list and create. Detail deliberately shares immutable checkout terms with authenticated customers who have the reference. |
| `POST /pay/intents/:id/capture`, `GET /pay/operations`, `POST /pay/operations/:id/actions` | Capture requires PIN and payer-owned funds and card, if supplied. Payment history is participant-scoped. Actions require PIN, with payer-only protected release and merchant-only refund or settlement. Settlement account must belong to the eligible merchant. |
| `GET /support/channels`, `POST /support/assistant`, `GET/POST /support/cases`, `GET /support/cases/:id`, `POST /support/cases/:id/actions`, `GET /support/queue` | Authenticated catalogue and fixed assistant topics. Cases and attached transaction references are caller-scoped. Staff queue, assignment, internal notes and actions require active support membership and appropriate case scope. |

Regression covers positive and negative cases for named financial objects, FX and recovery staff privileges, callbacks, session revocation, MFA and PIN. The review covers every registered route. An exhaustive actor-by-object fixture matrix and an independently assessed deployment remain separate gates. Logs deliberately treat 404 as an ambiguous missing or masked resource outcome. HTTP outcome events never contain an email, identifier, URL suffix or credential.

[Routes](../../monolithic/src/routes) · [Integration fixtures](../../monolithic/tests/integration) · [Security audit](FINTRANS_SECURITY_AUDIT.md)
