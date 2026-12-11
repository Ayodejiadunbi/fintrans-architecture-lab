# FinTrans security audit

| Control or finding | Evidence and disposition |
|---|---|
| Cash and FX database privileges | Day 6 catalog and regression checks deny direct balance and posting writes. A separate login is required for FX administration. The trusted API supplies customer identity to database functions. |
| Revocable JWT sessions | Migration 025 binds each token ID to an active user, requires a current session during ordinary API use, and supports logout. Signed fixture-only tokens require the explicit test fixture flag and an isolated database. |
| Brute force and request handling | Account and IP throttles, bounded JSON input, same-origin defaults and redacted fallback errors are implemented. Database-backed shared throttling passed the isolated check. Deployment proxy validation, maintenance scheduling and alert delivery remain open. |
| Local PostgreSQL trust | Isolated PostgreSQL 17 rehearsal verified SCRAM-only HBA, successful authentication for five login identities, and rejection of missing or wrong credentials. Owner host trust and TLS cutover remain separate. [Rehearsal](../security/postgresql-scram-cutover.md) |
| Supply chain | Initial `npm audit` identified two moderate development-only findings in the nodemon/minimatch chain. The watcher was replaced with Node's native watch mode. The final audit returned zero findings for the installed dependency tree. |
| MFA and PIN | Mandatory TOTP and enrolled PIN outside the explicit fixture policy. Enrolment, replay, password-only denial, missing/wrong/correct PIN, and revoked/expired session denial exercised. Factor key rotation remains open. |
| Provider confirmation | Verified role separation, signatures, replay and payload binding for simulated bank, wallet and remittance events. Provider keys are externally injected. All configured simulator channels use separately injected keys. Live provider verification remains open. |
| Additional verification | ZAP, Burp Suite, CodeQL, SonarQube, Trivy and Gitleaks coverage remains outstanding. Pattern scans are limited to recognisable credentials. Plan authorised manual review of authentication bypass, object-level access, injection, session fixation and revocation, tampering and privileged workflows. |

[Acceptance evidence](FINTRANS_ACCEPTANCE_CRITERIA.md) · [Risk register](FINTRANS_RISK_REGISTER.md)

## Backend acceptance update

The scoped tests exercised cross-customer case and receipt denial, agent assignment and private notes, card ownership/freeze/limit, checkout idempotency, protected release authorisation, settlement and refund ordering, session revocation and configurable MFA/PIN gates. Application-level throttles remain instance-local. Transaction posting and callback procedures continue to trust authenticated actors supplied by the API. Case text is handled as user data and is excluded from assistant inputs and audit metadata; robust DLP, retention, secure attachments and monitoring remain open. The [SCRAM cutover](../security/postgresql-scram-cutover.md) requires owner approval before host changes.


## Mandatory security package

Owner-supervised password and authenticator recovery use independent, single-use grants. The API cannot approve a recovery request. A dedicated operator role can approve a reviewed case and has no password-hash access. Successful workflow changes record audit and in-app notifications. Test evidence includes cross-user token binding, password grant expiry, concurrent redemption, duplicate requests and approvals, old session revocation, authenticator re-enrolment and denial of superseded credentials. [Policy](../security/simulated-account-recovery.md) · [Evidence](FINTRANS_SECURITY_PACKAGE_VERIFICATION.md)

Pay, card and bank workflows continue to use the same authoritative accounts and ledger. The mixed withdrawal/Pay-capture race checks that two individually affordable debits which exceed available funds together cannot both commit. Protected release requires the payer and merchant settlement requires the eligible owner and an owned, same-currency account. A checkout reference intentionally exposes the immutable payment terms to a signed-in customer. Owner-scoped support, receipt, account and payment data remain separate from those terms. [Settlement ADR](../architecture/decisions/ADR-005-simulated-merchant-settlement.md)

Remaining priority gaps include shared rate limits, host SCRAM/TLS cutover, hardened factor-key rotation, alerting for denied recovery and callback attempts, emergency account freeze and fraud escalation. Existing tests exercise named object routes and several product races. Cross-product race permutations, an exhaustive object-authorisation matrix, and independent security assessment remain open. Session revocation gates subsequent requests. An already authorised financial request can finish, and any stricter operation-level fencing needs a separately reviewed design.

[Security entry gate verification](FINTRANS_SECURITY_ENTRY_GATE.md)
