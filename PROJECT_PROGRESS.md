# FinTrans Global — Project Progress

## Project Information

- Project owner: Ayodeji Sunday Adunbi
- Programme: MSc Software Engineering with Management Studies
- University: Kingston University London
- Application: FinTrans Global
- Tagline: Digital Banking for a Borderless World
- Mission: Connecting Africa to the World
- Research: Monolithic versus Cloud-Based Microservices Architecture
- Development branch: develop
- Last updated: 8 December 2026

## Development Milestones

| Day | Development Target | Status |
|-----|--------------------|--------|
| 1 | PostgreSQL database and financial ledger | Completed |
| 2 | Atomic account creation and ledger integration | Completed |
| 3 | Transfers, idempotency and concurrency | Completed |
| 4 | Reversals, audit logging and notifications | Completed |
| 5 | Multi-currency financial implementation | Final documentation |
| 6 | Foreign exchange and regulatory eligibility | Pending |
| 7 | International remittance and payment corridors | Pending |
| 8 | Backend integration and security | Pending |
| 9-11 | React frontend development | Pending |
| 12-16 | Microservices and distributed systems | Pending |
| 17-23 | Docker, Kubernetes, AWS, Terraform and CI/CD | Pending |
| 24 | Monitoring and observability | Pending |
| 25-26 | Cybersecurity testing | Pending |
| 27-28 | Preliminary testing and feature freeze | Pending |
| 29-35 | Formal research experiments | Pending |
| 36-41 | Dissertation writing | Pending |
| 42-47 | Revision, viva and submission | Pending |

## Verified Git Checkpoints

| Commit | Implementation |
|--------|----------------|
| 40f1383 | Financial database foundation |
| 63654e4 | Atomic account and ledger creation |
| 93f6091 | Inter-customer transfers and integration testing |
| 780d470 | Financial reversals and audit integrity |
| 5440fe5 | Financial notifications and transactional integrity |
| 86eb331 | Expanded currency support and financial integrity |

## Day 5 Verified Results

- Supported currencies: 24.
- African currencies: 17.
- Two-decimal currencies: 19.
- Zero-decimal currencies: 5.
- Distinct integration tests verified: 108.
- Standard regression: 100 passed, 8 expected skips.
- Separate fixture-dependent tests: 8 passed.
- Integration test failures: 0.
- Database verification checks: 154 per database.
- Successful database verification executions: 308.
- Integration database customer accounts reconciled: 1053.
- Rollback database customer accounts reconciled: 258.
- Combined customer accounts reconciled: 1311.
- Financial reconciliation discrepancies: 0.

## Current Engineering Status

The monolithic financial core has been implemented
and verified in isolated testing environments.

Verified capabilities include:

- Customer authentication and account ownership.
- Automatic customer liability ledger creation.
- Multi-currency accounts.
- Deposits and withdrawals.
- Same-currency transfers.
- Double-entry accounting.
- Financial ledger immutability.
- Currency-specific monetary precision.
- Transaction idempotency.
- Concurrent transaction protection.
- Administrator-authorised reversals.
- Financial notifications and audit logging.
- Atomic rollback following simulated failures.
- Customer and system financial reconciliation.

## Current Limitations

- Cross-currency conversion is not yet implemented.
- Regulatory eligibility and payment corridors remain pending.
- Currency activation is not regulatory authorisation.
- Production database deployment has not been verified.
- Formal performance benchmarks have not been conducted.
- Full cybersecurity assessment remains outstanding.
- Frontend and microservices implementations remain pending.
- FinTrans Pay and other approved product capabilities
  must be tracked against the master project specification.

## Research Integrity

Both architectures must implement equivalent financial
rules and comparable workloads.

Functional test results must not be presented as
performance benchmark results.

Formal research findings must be based on measured
experimental data.

## Current Checkpoint

Day 5, milestone 15: Documentation and version control.

Remaining tasks:

1. Complete permanent project documentation.
2. Create session handover and engineering instructions.
3. Review all repository changes.
4. Commit and push approved changes to develop.
5. Begin Day 6 foreign exchange and regulatory eligibility.

## Production Restrictions

FinTrans Global remains an academic prototype.

No real customer funds may be processed before
appropriate regulatory approvals, security assessments
and operational safeguards are established.

## Detailed Implementation Documentation

- documentation/database/ledger-implementation.md
- documentation/learning/01-database-engineering.md

## Final Day 5 Verification Update

- Central database assertion executions: 308 passed.
- Standalone security assertion executions: 4 passed.
- Combined database assertion executions: 312 passed.
- Active currencies in both testing databases: 24 each.
- Remaining failure-injection triggers: 0.
- JavaScript syntax verification: passed.
- Git whitespace verification: passed.
- Financial implementation and verification: completed.
- Final Git commit and push: pending.

The standalone security verification script now
includes a database safety guard and an automated
clearing account count assertion.
