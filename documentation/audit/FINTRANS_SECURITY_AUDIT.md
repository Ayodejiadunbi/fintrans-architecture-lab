# FinTrans security audit

| Control or finding | Evidence and disposition |
|---|---|
| Cash and FX database privileges | Day 6 catalog and regression checks deny direct balance and posting writes. A separate login is required for FX administration. The trusted API supplies customer identity to database functions. |
| Revocable JWT sessions | Migration 025 binds each token ID to an active user, requires a current session during ordinary API use, and supports logout. Signed fixture-only tokens require the explicit test fixture flag and an isolated database. |
| Brute force and request handling | Account and IP throttles, bounded JSON input, same-origin defaults and redacted fallback errors are implemented. Multi-instance throttling and validation of deployment proxy settings are pending. |
| Local PostgreSQL trust | The prior local trust-authentication limitation remains open. The test-container rules include local and host trust entries alongside host SCRAM. Dedicated simulation roles authenticate using the configured password path. Review the local host separately before commercial use. Host authentication was not changed. |
| Supply chain | Initial `npm audit` identified two moderate development-only findings in the nodemon/minimatch chain. The watcher was replaced with Node's native watch mode. The final audit returned zero findings for the installed dependency tree. |
| MFA and PIN | Verified TOTP enrolment, replay prevention, revocation on enrolment, encrypted factors and PIN enforcement on protected operations after enrolment. Recovery, mandatory rollout and key rotation remain open. |
| Provider confirmation | Verified role separation, signatures, replay and payload binding for bank simulation. Provider keys are externally injected. All configured simulator channels use separately injected keys. Live provider verification remains open. |
| Additional verification | ZAP, Burp Suite, CodeQL, SonarQube, Trivy and Gitleaks coverage remains outstanding. Pattern scans are limited to recognisable credentials. Plan authorised manual review of authentication bypass, object-level access, injection, session fixation and revocation, tampering and privileged workflows. |

[Acceptance evidence](FINTRANS_ACCEPTANCE_CRITERIA.md) · [Risk register](FINTRANS_RISK_REGISTER.md)

## Backend acceptance update

The scoped tests exercised cross-customer case and receipt denial, agent assignment and private notes, card ownership/freeze/limit, checkout idempotency, protected release authorisation, settlement and refund ordering, session revocation and configurable MFA/PIN gates. Application-level throttles remain instance-local. Transaction posting and callback procedures continue to trust authenticated actors supplied by the API. Case text is handled as user data and is excluded from assistant inputs and audit metadata; robust DLP, retention, secure attachments and monitoring remain open. The [SCRAM cutover](../security/postgresql-scram-cutover.md) requires owner approval before host changes.
