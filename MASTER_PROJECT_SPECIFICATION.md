# FinTrans Global — Master Project Specification
Baseline: 6 December 2026. Reconstructed from agreed project plans; implementation status requires verification.

## Identity and objectives
FinTrans Global — Digital Banking for a Borderless World. Mission: Connecting Africa to the World.
Founder/developer: Ayodeji Sunday Adunbi, MSc Software Engineering with Management Studies, Kingston University London.
Repository: https://github.com/Ayodejiadunbi/fintrans-architecture-lab.git
Objectives: academically defensible comparison of monolithic and cloud-based microservices architectures; independent engineering competence; foundation for a potential commercial fintech platform.

## Engineering rules
Analyse, design, implement, verify syntax, execute tests, validate database integrity, document, commit after review. Preserve existing work and approved designs. Distinguish verified implementation from plans. Never expose secrets, fabricate results, perform destructive operations, push unreviewed changes or provision chargeable infrastructure without approval.

## Functional scope
Multi-currency accounts, deposits, withdrawals, internal transfers, external payment foundations, FX, remittance, beneficiaries, savings, notifications, reversals, financial insights, administration, mobile money foundations and FinTrans AI interface. Scope includes 24 currencies, 17 African; exact list must be verified from migration records. Academic external providers and KYC/AML are simulated. No real funds.

## Financial integrity
Double-entry accounting, immutable posted ledger, balanced entries per currency, atomic operations, safe decimal/minor-unit arithmetic, currency-specific precision, ownership checks, idempotency, concurrency protection, rollback, reconciliation and auditable reversals. Keep accounts and ledger together in the financial service. Verify successful deposits credit exactly once, duplicate requests cannot move money twice, invalid precision is rejected, concurrent requests preserve balances, failed transactions roll back and unauthorised access is rejected.

## Regulatory eligibility and remittance
Country/customer eligibility, account and currency permissions, transaction limits, payment corridors, provider eligibility, simulated KYC/AML, administrative policies and auditable decisions. Default deny where eligibility is absent. Equivalent rules in both architectures. FX rates, expiring quotes, rounding, dedicated ledger accounts and atomic conversion. Remittance fees, beneficiaries, simulated bank/mobile money providers, delivery estimates, status, settlement, reconciliation, safe retries and notifications.

## Technology and architecture
JavaScript, Node.js, Express, React, Vite, Tailwind, PostgreSQL, SQL, Python, Redis, RabbitMQ, REST, Swagger/OpenAPI. Conceptual microservices: API gateway, authentication, core financial service, FX/remittance and regulatory components, notification and audit services, service-owned databases. Transactional outbox, idempotent consumers, retries, dead-letter queues, timeouts, circuit breakers and secure inter-service communication. Strong consistency for authoritative financial operations. Monolith scales full replicas; microservices scale services independently. Docker, Compose, Kubernetes, Helm, Terraform, AWS EKS/ECR/RDS/IAM/VPC, GitHub Actions, Prometheus, Grafana, OpenTelemetry. Comparable resources for research.

## Security
Defence in depth: network, API, authentication, authorisation, database, ledger and infrastructure. Password hashing, JWT verification/expiry, secure sessions and revocation, MFA, transaction PIN and step-up authentication, RBAC, ownership, parameterised SQL, input validation/output encoding, rate limits, encryption, fraud prevention, audit logs, secret management, dependency security, WAF, DDoS protection, backup and disaster recovery. OWASP Top 10/API Top 10/ASVS, ISO 27001, NIST CSF, CIS Benchmarks, UK GDPR, MASVS for future native apps, PCI DSS where applicable. ZAP, Burp Suite, SonarQube, CodeQL, Gitleaks, Trivy, npm audit and Pytest. Authorised test environments only; no certification claims.

## Approved interface
Original screenshots are authoritative and must be uploaded separately. Purple/lilac/white, tagline and mission banner. Desktop navigation: Home, Banking, Payments, Global Finance, Cards, Financial Insights, FinTrans AI (Beta), Security, Help Centre. Balance, account cards, services, recent transactions, spending, AI and notifications. Mobile Home and Banking; Send Money, Add Money, Exchange, Pay Bills; Banking tabs Overview, Accounts, Savings; bottom navigation Home, Accounts, AI, Payments, More. Preserve approved branding and layouts; do not resolve desktop/mobile logo differences without approval.

## Research
Apache JMeter: 50, 100, 250, 500, 1000 concurrent virtual users; three repetitions per workload per architecture = 30 core runs. Equivalent datasets, workload and comparable infrastructure. Record p50/p95/p99 latency, throughput, errors, CPU, memory, DB connections, scalability, recovery time, financial consistency and deployment complexity. Load, stress, spike, soak, chaos, failover, recovery and concurrency tests. Preserve raw results, document warm-up/duration/resources, analyse with Python, Pandas, NumPy, SciPy and Matplotlib. No predetermined winner or fabricated findings.

## Professional development and future plans
Teach backend, frontend, full-stack, database, financial software, SDET, security, distributed systems, cloud, DevOps, system design, performance and reliability engineering. Explain logic, algorithms, debugging and interview reasoning. After dissertation: FinTrans Code Masterclass (line-by-line review, independent reconstruction, debugging and interviews), advanced PostgreSQL/MongoDB/MySQL/Redis training, then MediLink Health hospital and social care platform (detailed scope not yet recovered).

## Commercialisation
Separate academic prototype from regulated production. Assess production readiness, company jurisdiction and registration, ownership/governance, trademarks, IP and university/open-source obligations, business model, funding, FCA regulatory pathways, authorised banking/payment partners, safeguarding, KYC/AML/sanctions, data protection, independent audits, resilience, app store publication, controlled pilot and country-specific expansion. Verify immigration permissions before business activity. Company registration is not financial authorisation. No real funds or live regulated services before necessary approvals and safeguards. Exact commercial registration sequence remains to be agreed.

## Continuity
ChatGPT primary partner; VS Code hands-on; GitHub permanent source of truth. Introduce Codex selectively for repository-wide work, especially from Day 12 subject to progress. Maintain AGENTS.md, PROJECT_PROGRESS.md, SESSION_HANDOVER.md and detailed architecture/security/research/design records. At major checkpoints record branch, commit, changed files, migrations, actual tests, blockers and exact next task. Consult these before new conversations.

## Approved scope and governance update — 7 December 2026

1. Never rename an approved application without the project owner's explicit permission.
2. Never remove, merge, replace or omit an approved application without explicit approval.
3. Preserve the exact spelling and approved order of all eight applications.
4. Preserve previously approved features when introducing new functionality.
5. Consult the official specification before architectural, functional or interface changes.
6. Record every approved change in an Architecture Decision Record (ADR) or requirements change log.
7. Maintain the same approved product structure across ChatGPT, Codex, GitHub, databases, APIs, frontend designs and dissertation documentation.
8. Where an approved requirement cannot be recovered, investigate existing records; do not invent a replacement. Escalate unresolved conflicts to the project owner.
9. Only Ayodeji Sunday Adunbi, the project owner, can authorise changes to approved product names, scope and fundamental requirements.

# FinTrans Global — Official Product Registry

Version 1.0 | 7 December 2026 | Owner: Ayodeji Sunday Adunbi

| No. | Official application name | Product responsibility |
|---|---|---|
| 01 | FinTrans Banking | Everyday banking, accounts and savings |
| 02 | FinTrans Connect | Diaspora remittance, mobile money and bills |
| 03 | FinTrans Express | Professional and global money transfers |
| 04 | FinTrans Global Finance | Multi-currency financial services and foreign exchange |
| 05 | FinTrans Pay | Online payments, merchant services and protected transactions |
| 06 | FinTrans Cards | Virtual and physical card management |
| 07 | FinTrans Insights | Financial analytics, spending and budgeting |
| 08 | FinTrans AI | Intelligent financial assistance |

Names and order are carried forward from the latest register stated in this conversation. Responsibilities are summaries, not exhaustive feature specifications. Earlier approved features remain in scope. Follow FINTRANS_GOVERNANCE_POLICY.md.

## FinTrans Pay — approved current-development scope

1. Online checkout
2. Payment gateway and independently developed core payment engine
3. Digital wallet payments
4. Payment links
5. QR payments
6. Digital invoicing
7. Recurring and subscription payments
8. International merchant payments
9. Merchant dashboard and accounts
10. Developer APIs
11. Refunds, disputes and chargeback workflows
12. Fraud detection and prevention
13. Merchant settlement and reconciliation
14. Protected purchases with shipment tracking and conditional release
15. Protected business-to-business payments

Implement incrementally in both architectures. Simulate external regulated rails and courier integrations during research. Reuse the authoritative double-entry ledger. No real customer funds. Revised schedule and research scope require review; implementation is not verified. Preserve approved UI designs and obtain approval for layout changes.

Historical interface labels above are retained as design history, not authority to rename or omit products. Reconcile any layout conflict with the owner before implementation.


## Approved country reference governance update — 8 December 2026

Authority: Ayodeji Sunday Adunbi, Project Owner.
Status: Approved requirements; implementation pending.

The International Country Reference and Regulatory
Governance Law supplements all existing approved
project requirements.

### Mandatory requirements

1. Maintain comprehensive ISO 3166-1 country and
   territory reference data, targeting all 249
   officially assigned entries, subject to verification.
2. Preserve the existing 24 supported currencies,
   including 17 African currencies.
3. Support many-to-many country-currency relationships.
4. Separate country reference data from regulatory
   eligibility and commercial availability.
5. Enforce default-deny regulatory eligibility.
6. Restrict application access to authorised read-only
   country and currency reference data.
7. Record authoritative dataset sources, versions
   and provenance.
8. Maintain equivalent reference data and regulatory
   policies in both architectures.
9. Introduce changes through controlled forward
   database migrations.
10. Preserve all eight approved applications,
    existing functionality, branding, security
    and financial integrity requirements.

Country registration does not constitute regulatory
approval or authorisation to process financial
transactions.

All previously approved governance requirements
remain binding.

Only the project owner may authorise amendments.


## Approved desktop and mobile interface governance amendment — 8 December 2026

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

## Approved supplementary functionality — 11 December 2026

The [mandatory supplementary requirements](documentation/governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) govern the shared Help Centre, universal receipt engine and FinTrans Connect multi-source funding. The eight approved applications and their order remain binding. The Help Centre supports every application and the official website, including desktop and mobile.

These requirements are approved scope. Their implementation follows the Day 6 transaction-limit and FX gates and the accelerated research schedule. Where a feature is included in formal experiments, both architectures must implement equivalent business rules, security controls and simulated workloads.

### Dynamic Personalised Welcome System

The Dynamic Personalised Welcome System is a permanent shared platform requirement for desktop and mobile. It refreshes on authenticated entry, return, local time and date boundaries, daylight-saving transitions and time-zone changes. Apply 05:00–11:59 morning, 12:00–16:59 afternoon, 17:00–20:59 evening and 21:00–04:59 night. Use the customer's preferred or explicitly supplied given name, including international and Unicode names. Show a nameless greeting where individual name fields are unavailable.

Apply enabled personal celebrations before relevant local celebrations and ordinary time-based greetings. Use separate consent for sensitive personal or cultural preferences, current location selected by the customer or supplied through consent-based settings, device or selected IANA zone, and selectable greeting language. Nationality and religious beliefs must not be inferred. Support the existing 249-country and territory reference dataset and a versioned, verified, extensible calendar for fixed, movable, regional and annually confirmed events. Countries without reliable matching dates use the ordinary time-based greeting.

The shared service and responsive component must preserve the approved layouts and branding and provide equivalent contracts across architectures. Names appear only on authenticated, unlocked screens. Financial access must remain available if greeting preferences or celebration data are unavailable. No external calendar service is required at startup.

## Approved professional personal onboarding requirements

The personal journey includes identity and address data, verified contact control, separate supervised compliance review, mandatory MFA and transaction PIN. Account opening and money movement retain authoritative eligibility. Legacy customers require a compatibility path. Business KYB and enrolled device authentication are separate product requirements. Preserve all eight applications and approved branding. Device biometrics must remain OS-mediated and must never expose templates to FinTrans. [Registration ADR](documentation/architecture/decisions/ADR-007-verified-personal-registration.md)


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
