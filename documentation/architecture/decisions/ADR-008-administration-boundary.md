# ADR-008 · Administration Portal trust boundary

## Decision

Add a separate React/Vite application under `admin-frontend/`. The monolith serves its API under `/api/admin` using a separate PostgreSQL login and the `administration` schema. The eight customer products keep their existing identities, routes and financial data model. The existing customer application source is unchanged.

Staff identities are provisioned independently of customer registration. Staff authentication uses mandatory TOTP, bcrypt password verification and atomically consumed counters. The staff encryption key is independent of the customer factor key. The browser holds an opaque bearer in memory. The database stores its SHA-256 digest and enforces a 30-minute maximum and 10-minute idle limit. Sensitive suspension actions require a factor verified within five minutes. Existing customer MFA shares only the cryptographic TOTP calculation. Existing customer claims, enrollment SQL and ledger authorisation are preserved.

Staff reads use explicit projections. Role permissions are loaded from the database for every protected request. The dedicated API role has no direct customer table or ledger grants. Existing legacy operator flows retain their required operator identities, PINs and PostgreSQL grants. Staff sessions cannot impersonate these identities. A future mapping requires named staff authority and existing financial checks inside the atomic operation.

Staff suspension is the first maker-checker action. Makers cannot target themselves. An eligible, stepped-up approver must be distinct from the maker and target. The database locks the request, rechecks permissions and revokes the target's sessions in the same transaction. A matching replay returns the original decision. Audit insertion occurs in that transaction. Database privileges prevent runtime audit updates and deletions.

## Consequences and threat model

| Risk | Implemented mitigation | Residual work |
|---|---|---|
| Customer JWT escalation or cross-use of tokens | Separate token format, stores, middleware and connection pool. APIs deny caller-supplied staff identity. | Verify gateway equivalent and isolation at deployment. |
| Guessing, credential stuffing and TOTP replay | Shared PostgreSQL IP and identity budgets with staff-specific HMAC inputs. Compare bcrypt even for unknown users and consume the factor counter once. | Distributed monitoring, session cleanup and staff lifecycle policy. |
| Session theft and cross-site requests | In-memory bearer, no cookies, no-store, bounded session and correlation IDs. React escapes returned text. | Enforce TLS and admin origin policy in deployment. Security key and database login rotation procedures remain open. |
| Object enumeration and overexposure | Recheck permission on list, search and record access. Return approved projections and cap page size. Grants are organisation-wide for explicitly assigned operational roles. | Case and regional grants, duty-purpose tracking and export governance. |
| Unilateral execution, repeat approval or operator impersonation | Distinct maker, checker and target, fresh TOTP, transactionally locked decision and replay-safe result. Portal exposes no financial mutations. | Authorised KYC and financial execution mapping, production operator provisioning and supervised staff recovery. |
| Audit tampering | Runtime can append and read permitted events. No runtime UPDATE, DELETE or TRUNCATE grants. | Central collection, retention, independent monitoring and external tamper evidence. |

Keep staff identity and API contracts independent of the eventual service topology. Preserve customer account/ledger placement and existing double-entry, idempotency, reversal, restriction and eligibility rules. Microservices equivalence has not been implemented or verified.
