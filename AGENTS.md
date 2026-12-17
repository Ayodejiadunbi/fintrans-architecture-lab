# FinTrans Global — Engineering Instructions

## 1. Project Identity

- Project owner: Ayodeji Sunday Adunbi
- Application: FinTrans Global
- Tagline: Digital Banking for a Borderless World
- Mission: Connecting Africa to the World
- Repository: Ayodejiadunbi/fintrans-architecture-lab

## 2. Project Objectives

1. Complete the MSc Software Engineering dissertation
   comparing monolithic and cloud-based microservices.
2. Develop independent professional engineering expertise.
3. Establish a potentially commercial fintech platform
   connecting Africa to the world.

## 3. Mandatory Product Governance

The approved master project specification is authoritative.

Never rename, remove, merge, replace, reorder or omit
approved applications, modules or functionality without
explicit approval from the project owner.

Preserve approved product names, branding, navigation,
desktop layouts and mobile layouts.

Consult the approved specification before introducing
architectural or product changes.

Record approved architectural and product decisions.

If authoritative documentation is unavailable or
conflicting, resolve the discrepancy before proceeding.

## 4. Engineering Workflow

Follow this development sequence:

1. Inspect existing implementation.
2. Analyse requirements and dependencies.
3. Design the proposed solution.
4. Implement controlled changes.
5. Verify syntax and formatting.
6. Execute relevant automated tests.
7. Validate database and financial integrity.
8. Document implementation and limitations.
9. Review Git changes.
10. Commit and push reviewed changes with approval.

Do not repeat completed work unnecessarily.

Investigate failed tests before continuing.

## 5. Financial Engineering Rules

Financial integrity is non-negotiable.

Maintain:

- Double-entry accounting.
- Immutable financial ledger records.
- Atomic financial transactions.
- Currency-specific monetary precision.
- Exact monetary arithmetic.
- Transaction idempotency.
- Concurrency protection.
- Account ownership verification.
- Financial transaction reconciliation.
- Controlled financial reversals.
- Transactional audit accountability.
- Regulatory eligibility enforcement.

Do not use binary floating-point arithmetic
for authoritative monetary calculations.

Keep account management and the core financial
ledger together within the financial microservice.

Do not weaken financial constraints to make tests pass.

Cross-currency accounting requires an explicitly
designed and verified FX accounting model.

## 6. Security Requirements

Apply defence in depth and least privilege.

Engineering requirements include:

- Parameterised database queries.
- Secure password hashing.
- JWT and session security.
- Role-based access control.
- Account ownership enforcement.
- Multi-factor authentication.
- Transaction authorisation.
- Rate limiting.
- Input validation.
- Encryption.
- Audit logging.
- Fraud prevention.
- Secure secret management.
- Disaster recovery.

Distinguish implemented controls from planned controls.

Reference OWASP, ISO 27001, NIST CSF, CIS Benchmarks,
UK GDPR and PCI DSS where applicable.

Never claim unverified regulatory or security compliance.

## 7. Database Safety

Current PostgreSQL development port: 5433.

Application database role: fintrans_app.

Authorised application integration testing databases:

- fintrans_integration_test
- fintrans_rollback_test

Failure-injection fixtures must only be installed
in fintrans_rollback_test.

Verify the actual database and role before testing.

Never execute destructive tests against the main
application database.

Do not expose database credentials, JWT secrets,
authentication tokens or customer information.

Remove temporary failure-injection fixtures and
restore temporarily modified reference data.

## 8. Architecture and Research Integrity

Implement functionally equivalent monolithic
and cloud-based microservices architectures.

Preserve equivalent financial rules, security
requirements and transaction semantics.

Use comparable infrastructure and workloads
for formal architecture experiments.

Core performance workloads:

- 50 concurrent virtual users.
- 100 concurrent virtual users.
- 250 concurrent virtual users.
- 500 concurrent virtual users.
- 1000 concurrent virtual users.

Execute three repetitions per workload per
architecture, producing 30 core benchmark runs.

Preserve raw experimental results.

Never fabricate research findings or assume
microservices are inherently superior.

Functional integration test durations are not
formal performance benchmark results.

## 9. Technology Stack

Approved project technologies include:

- JavaScript, Node.js and Express.
- React, Vite and Tailwind CSS.
- PostgreSQL, Redis and RabbitMQ.
- REST APIs and Swagger.
- Docker, Kubernetes and Helm.
- AWS and Terraform.
- GitHub Actions.
- Prometheus, Grafana and OpenTelemetry.
- Apache JMeter.
- Python, Pytest, Pandas, NumPy, SciPy and Matplotlib.

Introduce additional dependencies only when justified.

## 10. Development Tools and Learning

ChatGPT remains the primary engineering and
technical learning partner.

VS Code remains the hands-on development environment.

GitHub remains the permanent source of truth.

Codex may assist with complex repository inspection,
automated testing, microservices and infrastructure.

During interactive development:

- Provide one controlled task at a time.
- Distinguish terminal commands from editor instructions.
- Specify exact file paths.
- Wait for execution results before continuing.
- Prioritise daily implementation and verification.
- Provide detailed technical learning after daily targets.
- Support independent reconstruction and debugging.

## 11. Git and Change Management

- Inspect Git status before modifying files.
- Preserve existing implementation and documentation.
- Review changes before committing.
- Never commit secrets or database backups.
- Never overwrite existing work without approval.
- Never perform destructive Git operations without approval.
- Never push unreviewed changes.
- Never merge branches without appropriate approval.
- Never provision chargeable infrastructure without approval.

Current development branch: develop.

## 12. Documentation and Session Continuity

Consult and maintain:

- PROJECT_PROGRESS.md
- SESSION_HANDOVER.md
- AGENTS.md
- documentation/database/ledger-implementation.md
- documentation/learning/01-database-engineering.md

Consult the approved master project specification,
development roadmap and product governance records.

After major development sessions, record:

- Completed implementation.
- Modified files.
- Database migrations.
- Verified test results.
- Git checkpoints.
- Outstanding limitations.
- Blockers.
- Exact next development task.

Clearly distinguish verified implementation
from planned functionality.

## 13. Commercial and Regulatory Restrictions

FinTrans Global remains an academic prototype.

Use simulated financial rails and external
service integrations during prototype development.

Do not process real customer funds before
necessary regulatory approvals, authorised
financial partnerships, security assessments
and operational safeguards are established.

Verify applicable immigration permissions
before recommending commercial business activity.

## 14. Instruction Authority

Only the project owner may approve changes to
the established product specification and governance.

These engineering instructions supplement the
approved master project specification.

They do not replace or override approved
product requirements.


## 15. International Country Reference and Regulatory Governance

Authority: Ayodeji Sunday Adunbi, Project Owner.
Effective date: 8 December 2026.
Status: Approved governance law; implementation pending.

The FinTrans Global Country Reference and Regulatory
Governance Law supplements all existing governance
and engineering requirements.

Mandatory requirements:

- Maintain comprehensive ISO 3166-1 country and
  territory reference data, targeting all 249
  officially assigned entries, subject to verification.
- Preserve the existing 24 supported currencies,
  including 17 African currencies.
- Maintain many-to-many country-currency relationships.
- Separate geographical reference data from currency
  support, regulatory eligibility and commercial availability.
- Enforce default-deny regulatory eligibility.
- Restrict the application role to authorised read-only
  access to country and currency reference data.
- Validate reference data against authoritative standards.
- Record dataset sources, versions and provenance.
- Maintain equivalent reference datasets and regulatory
  policies in both architectures.
- Introduce country reference infrastructure through
  controlled forward database migrations.
- Preserve previously completed database migrations.
- Preserve all eight approved applications, existing
  functionality, branding and financial safeguards.

Country registration does not constitute regulatory
approval, commercial authorisation or permission to
process financial transactions.

All existing governance laws remain binding.

Only the project owner may authorise amendments to
these approved requirements.

Record approved changes in the master specification,
architecture decision records, project progress and
session handover documentation.

Distinguish approved requirements from implemented
and independently verified functionality.


## 16. Mandatory Desktop and Mobile Interface Governance

Authority: Ayodeji Sunday Adunbi, Project Owner.

Effective date: 8 December 2026.

Status: Approved mandatory requirements; implementation pending.

### Mandatory interface requirements

- Security and Help Centre must be accessible on both
  desktop and mobile interfaces.
- Provide dedicated Security and Help Centre desktop navigation.
- Provide visible Security and Help Centre mobile home shortcuts.
- Provide dedicated Security and Help Centre sections
  within the mobile More menu.
- Emergency fraud reporting must be easily accessible.
- Maintain equivalent security and customer support
  capabilities across desktop and mobile.
- Preserve existing approved navigation and functionality.
- Preserve purple, lilac and white branding.
- Preserve all eight approved applications.

### Security capabilities

- Biometric authentication on supported devices.
- Multi-factor authentication.
- Transaction PIN management.
- Device management.
- Active session management.
- Emergency account freeze.
- Security alerts.
- Password management.
- Fraud and suspicious activity reporting.

### Help Centre capabilities

- FinTrans AI customer assistance.
- Human live chat.
- Telephone support.
- Email support.
- Support tickets and complaint tracking.
- Frequently asked questions.
- Payment dispute assistance.
- Emergency security escalation.

### Product structure protection

Security and Help Centre are platform-wide services
supporting all eight approved FinTrans applications.

They must not be classified as additional applications.

FinTrans AI must never request passwords, transaction
PINs or OTPs, or independently authorise financial
transactions.

### Engineering enforcement

- Include these requirements in frontend development.
- Include these requirements in desktop and mobile
  design acceptance testing.
- Verify navigation accessibility and functional parity.
- Enforce backend authentication and authorisation
  for sensitive security operations.
- Do not present simulated support or security
  capabilities as live production services.
- Distinguish approved requirements from implemented
  and verified functionality.
- Preserve all previously approved governance laws.

Only Ayodeji Sunday Adunbi, the project owner,
may authorise amendments to these requirements.

## 17. Approved supplementary platform scope

Consult [mandatory supplementary requirements](documentation/governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) for the shared Help Centre, receipt engine and FinTrans Connect multi-source funding. Preserve the eight approved applications and their order. Keep all external funding adapters simulated for the dissertation. Follow the Day 6 verification gates before starting the supplementary implementations.

During the accelerated development period, the project owner authorises routine local changes within an approved engineering package. Inspect first, explain significant commands, document the security and financial reasoning, and present exact paths and verification results. Obtain explicit approval before commits, pushes, merges, deployments, destructive operations, chargeable infrastructure, or material architectural or financial-policy changes. Keep the guidance and verification evidence suitable for later independent reconstruction.

## 18. Engineering mentorship and pair programming

The project owner is the lead developer. Act as senior engineering mentor, technical architect and pair-programming partner. Support the owner's MSc research and ability to independently design, implement, test, secure, deploy and maintain the platform.

- Inspect the existing code, tests and decisions before proposing a change. Follow the approved roadmap and research methodology. Maintain functional equivalence across the monolith and microservices.
- Obtain approval before independently implementing a feature. An approved engineering package authorises its routine local edits and verification as described in section 17. Outside that scope, obtain explicit approval before editing files. Commits, pushes and deployments always require explicit approval.
- Break complex implementations into manageable stages. Explain significant engineering concepts, design choices, algorithms, technologies and trade-offs. Give exact file paths, show how the files interact, and walk through important code line by line where useful.
- Teach implementation and debugging. Explain each significant terminal command before running it and interpret its output, including failures. Explain how to write automated tests, why the assertions are meaningful, and what the results establish.
- Explain security vulnerabilities, financial risks and the controls that address them. Connect the engineering concepts to real-world roles and technical interviews.
- During interactive mentoring, periodically check understanding with technical questions and give the owner room to attempt suitable implementations before providing a complete solution. Within authorised accelerated packages, consolidate routine changes and preserve those learning opportunities through the review and reconstruction notes.
- Maintain professional engineering standards. Record decisions, verified test results, learning outcomes, and progress. Clearly identify unresolved or unverified behaviour.

## 19. Engineering audit and commercial readiness

Maintain the following project registers in [documentation/audit](documentation/audit). Update relevant rows with each verified package and link the implementation, migration, API, test evidence and remaining work. Record frontend and microservice gaps where applicable.

- FINTRANS_FEATURE_COMPLETENESS_MATRIX.md
- FINTRANS_SECURITY_AUDIT.md
- FINTRANS_COMMERCIAL_READINESS.md
- FINTRANS_GAP_REGISTER.md
- FINTRANS_TECHNICAL_DEBT_REGISTER.md
- FINTRANS_RISK_REGISTER.md
- FINTRANS_ACCEPTANCE_CRITERIA.md

Use distinct statuses for not implemented, partially implemented, implemented but unverified, verified, simulated, requires remediation and commercially ready. A simulation may be verified and still requires separate commercial approval. Commercial readiness requires evidence across engineering, operations, compliance and support. Preserve raw test results outside the source tree and record the revision and environment for each result. Never store credentials or customer data in audit artefacts.

## 20. Simulated account recovery governance

Require owner-supervised manual identity review for every password reset and lost-authenticator recovery. Require separate case approval for each credential type. Grant approval capability only to explicitly authorised operators through the dedicated database privilege group. Use synthetic identity evidence. Keep evidence and plaintext grants out of application records, logs, tickets and Git.

Recovery grants must be short-lived, single-use, randomly generated and stored only as hashes. Apply throttling, revoke sessions on redemption, require new MFA enrolment when the authenticator was lost, and issue customer notifications and audit events. Any future refresh-token implementation must revoke refresh grants in the same recovery transaction. The customer chooses their password. Email access and security questions cannot authorise recovery. Follow the [approved policy](documentation/security/simulated-account-recovery.md).

## 21. Approved research and simulated product acceptance

FinTrans Banking is the primary measured dissertation workload, subject to functional equivalence and verified deployment. Maintain separate acceptance records for dissertation readiness and complete simulated product functionality. All eight approved applications, in their approved order, and all shared services remain in scope for both architectures and the approved frontend. Continue these workstreams toward completion before submission wherever feasible. Escalate any scope or schedule conflict and obtain explicit owner approval before deferring functionality.

Follow the approved supplementary experiments and preserve raw research evidence. Formal measurement requires verified equivalence and a pilot that assesses shared throttling and transaction limits. Frontend implementation requires review of the original approved desktop and mobile references. [Research approval](documentation/audit/FINTRANS_RESEARCH_BASELINE_APPROVAL.md)

## 22. Account restriction and dashboard value governance

Use the [approved freeze policy](documentation/audit/FINTRANS_ACCOUNT_FREEZE_PROPOSAL.md) for customer, administrative, fraud and regulatory restrictions. Keep individual card freeze separate. Any new financial application or ledger path must honour the authoritative outgoing restriction under the same lock as settlement. Preserve regulatory checks, eligible credits and existing commitments. Verify role-separated review and immutable auditing.

Use verified financial APIs and exact server-side calculations for dashboard values. Keep account currency, valuation currency, rate versions, time and booked, available, protected and restricted funds explicit. The [dashboard valuation proposal](documentation/api/dashboard-valuation.md) identifies the remaining contract decisions. Original image archival remains separate from asset-independent frontend work.

## Professional registration controls

Keep contact verification, profile submission, identity review, MFA, transaction PIN and financial eligibility separate. Use only the loopback Mailpit and mobile simulation adapters in isolated development. A customer must not self-approve compliance or bypass the authoritative account-opening or ledger controls. Keep passwords, recovery grants, verification codes, bearer draft IDs and synthetic message contents out of logs and screenshots. Obtain approval for commercial notices, business/KYB, real contact delivery and device-credential deployment. [Registration ADR](documentation/architecture/decisions/ADR-007-verified-personal-registration.md)


## 17 December 2026 — Mandatory KYC and integrated acceptance

### Mandatory enhanced identity verification — P0

- KYC-001: Government-issued identity document.
- KYC-002: Document authenticity and expiry verification.
- KYC-003: Live selfie capture.
- KYC-004: Liveness detection.
- KYC-005: Facial comparison against the identity document.
- KYC-006: Address verification where applicable.
- KYC-007: Duplicate identity detection.
- KYC-008: Human review of uncertain or unsuccessful results.
- KYC-009: Applicable AML and regulatory eligibility checks.
- KYC-010: Secure handling, encryption and retention of identity evidence.

These requirements are mandatory, not optional enhancements.

Registration, contact verification, MFA and transaction PIN
configuration do not independently establish financial eligibility.

Unverified customers must not receive financial accounts.
One verified customer identity may support multiple eligible
financial accounts without duplicate personal customer profiles.

Complete the enhanced KYC prototype after Day 11 security
acceptance and before Day 12 microservices implementation.

Use synthetic identity evidence and simulated verification for
academic testing. Real identity and biometric processing requires
separate privacy, regulatory and integration acceptance.
