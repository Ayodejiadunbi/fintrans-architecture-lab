# FinTrans Database Engineering Study Guide

## Case Study 001: Currency Validation Permissions

Date: 3 December 2026

### Problem

The Node.js application encountered PostgreSQL error 42501
when processing a financial transaction.

### Root Cause

The currency validation function used SELECT FOR SHARE.
This row-locking operation requires additional privileges
beyond ordinary SELECT access.

The restricted application role did not have the required
UPDATE privilege on the currencies table.

### Engineering Solution

Migration 003 introduced SECURITY DEFINER for the
currency validation function.

The function executes with its owner's privileges rather
than the calling application's privileges.

A controlled search_path was configured.

Public execution privileges were revoked, and execution
was explicitly granted to fintrans_app.

The application was not granted direct UPDATE access
to currency definitions.

### Important Concepts to Study

- PostgreSQL roles and privileges
- Principle of least privilege
- SECURITY DEFINER versus SECURITY INVOKER
- PostgreSQL row-level locking
- FOR SHARE versus FOR UPDATE
- Function search_path security
- Corrective database migrations
- Database allowlisting
- Atomic database restoration
- Regression testing
- Integration testing
- Double-entry accounting
- Financial reconciliation

### Verified Results

- Complete migration replay succeeded.
- All 62 regression tests and assertions passed.
- Actual Node.js application authentication succeeded.
- A GBP 30 deposit completed successfully.
- Current account increased from GBP 60 to GBP 90.
- Savings account remained GBP 140.
- All 17 accounting journals balanced.
- All 34 accounting postings were recorded.
- All eight currencies reconciled.
- Financial discrepancy was zero.

### Viva Questions

1. Why did the original currency validation function fail?
2. Why did we avoid granting UPDATE access to the application?
3. What is the difference between SECURITY DEFINER and INVOKER?
4. Why did we restore the original backup before migration replay?
5. How did we demonstrate that the correction was reproducible?
6. How does double-entry accounting protect financial integrity?

### Remaining Security Improvements

Use a dedicated least-privilege function owner instead
of a privileged administrator in a production environment.

These results demonstrate academic prototype correctness
for the tested scenarios, not production banking readiness.

---

## Case Study 002: Atomic Account and Ledger Creation

Date: 3 December 2026

### Engineering problem

Every customer bank account must have a corresponding
liability ledger account.

Creating these records independently could leave an
incomplete account if the second operation fails.

### Implemented solution

- PostgreSQL transactions using BEGIN, COMMIT and ROLLBACK.
- Shared database client across model functions.
- Automatic customer liability ledger creation.
- Deferred constraint trigger through migration 004.
- Account number collision handling.
- Restricted application database permissions.

### Technical challenge: PostgreSQL error 42P08

PostgreSQL could not consistently infer the parameter type
when the same parameter was used as UUID and text.

Explicit UUID and TEXT casts resolved the ambiguity.

### Important concepts to revise

- Atomicity and ACID properties.
- Database connection pooling.
- Deferred constraint triggers.
- PostgreSQL parameter type inference.
- Explicit type casting.
- Foreign keys and referential integrity.
- Database rollback and fault injection.
- Customer liability accounting.
- Regression testing and migration reproducibility.

### Verified results

- 65 of 65 automated database tests passed.
- Complete migration replay from the original backup.
- 16 historical transactions successfully migrated.
- 16 accounting journals verified.
- 32 double-entry postings verified.
- Eight currencies reconciled.
- Zero financial discrepancies.
- Zero orphan customer accounts.
- Node.js account creation verified under fintrans_app.
- Simulated ledger creation failure successfully rolled back.

### Viva and interview questions

1. Why must account and ledger creation be atomic?
2. What is a deferred constraint trigger?
3. Why do both model functions share a database client?
4. What happens when ledger creation fails?
5. Why did PostgreSQL return error 42P08?
6. How does regression testing protect existing functionality?
7. Why are database constraints necessary alongside application validation?
8. How does migration replay demonstrate reproducibility?

### Remaining limitations

These results demonstrate controlled database and application
service testing, not production banking certification.

HTTP integration, inter-customer transfers, additional
concurrency testing and broader security assessments remain
outstanding.

## Case Study 003: Financial Transaction Atomicity and Concurrency

### Engineering implementation

- Enabled secure transfers between different customers.
- Enforced source account ownership.
- Protected recipient account balances from unauthorised disclosure.
- Used PostgreSQL row-level locking to prevent concurrent overspending.
- Used consistent account locking order to reduce deadlock risks.
- Implemented idempotency to prevent duplicate financial transactions.
- Maintained atomic balance updates and double-entry ledger postings.
- Created reusable SQL fault-injection and cleanup fixtures.
- Restricted automated testing to isolated test databases.

### Verified testing results

- Standard integration suite: 11 passed, 1 intentionally skipped.
- Fault-injection integration suite: 12 passed, 0 failed.
- Database verification suite: 65 checks passed in both test databases.
- Concurrent duplicate requests produced one financial transaction.
- Concurrent transfers prevented double spending.
- Simulated ledger failure preserved balances and prevented incomplete financial records.
- Temporary failure trigger and function were removed successfully.

### Important concepts to master

- ACID transaction properties.
- PostgreSQL SELECT FOR UPDATE.
- READ COMMITTED isolation.
- Race conditions and deadlock prevention.
- Financial transaction idempotency.
- Atomic rollback and fault-injection testing.
- Database isolation and least-privilege access.
- HTTP integration testing using Node.js.
- Graceful HTTP server and database connection cleanup.

### Viva and technical interview questions

1. How does FinTrans prevent double spending?
2. Why must account updates and ledger postings share one transaction?
3. How does idempotency prevent duplicate payments?
4. Why are accounts locked in a consistent order?
5. How did you demonstrate financial transaction atomicity?
6. Why should fault injection use an isolated database?
7. How does FinTrans protect recipient account information?
8. What is the difference between integration and fault-injection testing?

### Current limitations

- Testing uses synthetic financial data.
- Concurrent HTTP requests do not guarantee simultaneous database execution.
- Passing these tests does not establish production banking readiness.
- Additional security and distributed-system testing remain necessary.

## Case Study 004: Migration Transaction Boundaries and Concurrency Protection

### Engineering problem

The migration manifest failed when migrations 002 and 004
attempted to execute LOCK TABLE outside an explicit SQL
transaction.

PostgreSQL returned:

LOCK TABLE can only be used in transaction blocks.

### Root cause

- PostgreSQL requires explicit transaction boundaries for LOCK TABLE.
- A PL/pgSQL BEGIN block is not an SQL transaction boundary.
- Earlier migration statements had already committed.
- The migration manifest permitted outdated testing databases.

### Engineering solution

- Added explicit BEGIN and COMMIT around migration 002.
- Added explicit BEGIN and COMMIT around migration 004.
- Preserved migration 005's existing transaction boundaries.
- Restored the original database backup into an isolated database.
- Successfully replayed the complete migration sequence.
- Restricted the manifest to the latest authorised replay database.

### Verified results

- Complete migration replay succeeded.
- All 72 database checks passed.
- 16 historical accounting journals verified.
- 32 historical financial postings verified.
- Eight currencies reconciled.
- Zero financial discrepancies.

### Important concepts to master

- SQL transaction boundaries.
- PL/pgSQL procedural blocks.
- PostgreSQL table-level locking.
- Autocommit behaviour.
- Migration dependency ordering.
- Database backup and restoration.
- Migration reproducibility.
- Fail-fast database execution.

### Viva and technical interview questions

1. Why does LOCK TABLE require a transaction?
2. What is the difference between SQL BEGIN and PL/pgSQL BEGIN?
3. When are PostgreSQL transaction locks released?
4. Why did earlier migrations remain committed?
5. How does restoring a backup improve migration testing?
6. Why must migration safety checks remain consistent?
7. What are the advantages of versioned database migrations?

### Current limitations

- The complete migration manifest is not globally atomic.
- Migration history and checksum tracking are not yet implemented.
- The corrected database allowlist has been inspected but
  requires execution-based verification.
- The original development database remains unmigrated.


## Case Study 005: Financial Transaction Reversals

### Engineering objective

Correct completed financial transactions without modifying
or deleting their original accounting records.

### Engineering implementation

- Introduced compensating financial transactions.
- Linked reversals to their original transactions.
- Preserved original transaction immutability.
- Implemented administrator-only reversal authorisation.
- Verified current administrator privileges against the database.
- Prevented duplicate reversals using a partial unique index.
- Implemented reversal idempotency.
- Prevented reversals of reversal transactions.
- Validated original transaction amount and currency.
- Enforced inverse transaction types and account directions.
- Prevented reversals that would cause insufficient funds.
- Recorded compensating double-entry ledger postings.
- Recorded successful reversal audit events.
- Maintained atomic financial and audit operations.
- Exposed reversal references securely in transaction history.

### Verified integration testing results

Standard integration environment:

- Total tests: 23.
- Passed: 20.
- Failed: 0.
- Intentionally skipped: 3 fault-injection tests.
- Execution duration: approximately 28.57 seconds.

Earlier dedicated fault-injection environment:

- Total tests: 22.
- Passed: 22.
- Failed: 0.
- Simulated ordinary ledger failure successfully rolled back.
- Simulated reversal ledger failure successfully rolled back.
- Simulated reversal audit failure successfully rolled back.

### Latest database verification results

- All 72 automated database checks passed.
- 231 customer accounts reconciled.
- 292 accounting journals verified.
- 584 double-entry financial postings verified.
- 37 completed reversals examined.
- All seven reversal integrity assertions passed.
- Eight supported currencies reconciled.
- GBP clearing debits: 17370.00.
- GBP clearing credits: 4880.00.
- GBP customer liabilities: 12490.00.
- Financial discrepancy: 0.00.
- Orphan customer accounts: zero.

All monetary values represent synthetic testing data.

### Important concepts to master

- Compensating transactions.
- Immutable financial records.
- Partial unique indexes.
- Self-referencing foreign keys.
- Database constraint triggers.
- Role-based access control.
- Stale JWT authorisation claims.
- Idempotent financial operations.
- Concurrent reversal protection.
- Audit accountability.
- Transaction rollback.
- Financial reconciliation.
- Customer transaction history privacy.

### Viva and technical interview questions

1. Why should completed financial transactions remain immutable?
2. How does a compensating transaction correct an original payment?
3. How does FinTrans prevent duplicate reversals?
4. What is a partial unique index?
5. Why must administrator privileges be checked against the database?
6. What happens when a reversal has insufficient funds?
7. Why must audit recording share the financial transaction boundary?
8. How did fault-injection testing demonstrate atomicity?
9. How does FinTrans protect reversal history from unauthorised users?
10. How do compensating postings preserve double-entry accounting?
11. What is the difference between rollback and financial reversal?

### Current limitations

- Only full transaction reversals are currently supported.
- Partial reversals require additional financial rules.
- Application database privileges require further restriction.
- Database integrity constraints do not replace API authorisation.
- Administrator provisioning requires stronger privilege separation.
- The latest history test has not been rerun in the fault-injection
  environment.
- Distributed transaction compensation remains future work.
- These results do not establish production banking readiness
  or regulatory compliance.

## Case Study 006: Financial Notification Integrity and Transactional Atomicity

### 1. Engineering objective

Implement secure, reliable and transactionally consistent financial
notifications for deposits, withdrawals, transfers and reversals.

Notifications must accurately identify affected customers without
exposing confidential information or generating duplicate records.

### 2. Database integrity controls

Migration 006 introduced the following controls:

- A transaction notification must reference a financial transaction.
- Read notifications must have a valid read timestamp.
- Unread notifications must not have a read timestamp.
- A partial unique index prevents duplicate financial notifications
  for the same customer and transaction.
- A composite index supports efficient notification history retrieval.

The partial unique index applies specifically to financial
transaction notifications rather than every notification category.

### 3. Application architecture

The implementation follows separation of concerns:

- Model: Executes parameterised PostgreSQL queries.
- Service: Implements notification business rules.
- Controller: Validates requests and constructs HTTP responses.
- Routes: Defines authenticated notification endpoints.
- Transaction service: Coordinates financial and notification writes.

The notification service receives the existing PostgreSQL transaction
client rather than obtaining a separate database connection.

### 4. Transactional atomicity

Financial transactions and their associated notifications are
committed within the same database transaction.

The transaction workflow includes:

1. Begin the database transaction.
2. Validate and lock the relevant accounts.
3. Update operational account balances.
4. Complete the financial transaction.
5. Record balanced accounting journal entries.
6. Record the required audit entry for reversals.
7. Create notifications for affected customers.
8. Commit all changes together.

If notification creation fails, the entire transaction is rolled back.

This prevents financial changes from being committed while their
required in-app notifications remain incomplete.

### 5. Customer ownership and privacy

Authenticated customers can retrieve and update only their own
notifications through the notification API.

Implemented endpoints:

- GET /api/notifications
- GET /api/notifications/unread-count
- PATCH /api/notifications/:notificationId/read

Customer identity is obtained from the authenticated JWT rather
than an untrusted customer identifier supplied in the request body.

Notifications do not disclose administrative reversal reasons
or unnecessary counterparty information.

### 6. Idempotency and concurrency

Repeated financial requests using the same idempotency key must
not create additional financial transactions or notifications.

The database unique index provides an additional protection layer
against duplicate transaction notifications.

An internal transfer between accounts belonging to the same
customer produces one combined notification.

An inter-customer transfer produces separate notifications for
the sender and recipient.

### 7. Controlled failure injection

Five financial failure scenarios were exercised:

- Ordinary transaction ledger failure.
- Reversal ledger failure.
- Reversal audit failure.
- Ordinary transaction notification failure.
- Reversal notification failure.

Temporary PostgreSQL triggers deliberately generated exceptions
inside financial transactions.

Notification failure tests verified that previously completed
operations within the same transaction were rolled back.

Verification included account balances, transaction records,
accounting journals, ledger postings, notifications and,
where applicable, reversal audit records.

All temporary failure triggers and functions were removed
after testing, and their absence was verified.

### 8. Automated integration testing results

Rollback environment:

- Total tests: 28.
- Passed: 28.
- Failed: 0.
- Skipped: 0.
- Execution duration: approximately 45.77 seconds.

Normal integration environment:

- Total tests: 28.
- Passed: 23.
- Failed: 0.
- Intentionally skipped: 5.
- Execution duration: approximately 35.12 seconds.

The five skipped tests require controlled failure-injection
fixtures and are intentionally restricted to the rollback database.

These results represent 51 successful test executions across
two environments, not 51 distinct integration tests.

Execution durations are functional testing observations,
not formal architecture performance benchmarks.

### 9. Database verification results

Notification verification introduced ten additional assertions,
increasing the central verification suite from 72 to 82 tests
and assertions across twelve suites.

| Metric | Integration | Rollback | Migration replay |
|---|---:|---:|---:|
| Tests and assertions passed | 82/82 | 82/82 | 82/82 |
| Customer accounts | 288 | 156 | 2 |
| Accounting journals | 374 | 190 | 16 |
| Ledger postings | 748 | 380 | 32 |
| Financial notifications | 104 | 60 | 0 |
| Currencies reconciled | 8 | 8 | 8 |
| GBP clearing balance | 15810.00 | 8610.00 | 200.00 |
| Financial discrepancy | 0.00 | 0.00 | 0.00 |

The same 82 tests and assertions were executed across three
isolated databases, producing 246 successful verification
executions rather than 246 distinct tests.

### 10. Migration replay evidence

The original pre-ledger backup was restored into an isolated
migration replay database.

The final database contained the expected ledger structures,
notification constraints and indexes.

The original customer balances were preserved:

- Current account: GBP 60.00.
- Savings account: GBP 140.00.
- Total customer liabilities: GBP 200.00.

All 82 verification tests and assertions passed.

The initial migration execution output was not captured.
A subsequent execution was correctly rejected because the
financial ledger tables already existed.

The final database state and duplicate migration protection
were verified, but the initial migration execution was not
fully observed.

The original fintrans_monolith database remains unmigrated.

### 11. Architectural trade-offs and limitations

The monolithic implementation deliberately couples financial
transactions and in-app notification persistence within one
ACID transaction.

This provides strong consistency but introduces an availability
dependency: notification persistence failure prevents financial
transaction completion.

The future microservices implementation should investigate
the transactional outbox pattern, reliable message delivery,
idempotent consumers and eventual consistency.

External email delivery must not occur inside the financial
database transaction.

Additional limitations:

- Customer ownership is enforced through application logic;
  the shared database role does not independently enforce
  customer-level access isolation.
- Historical financial notifications were not backfilled.
- Migration replay contains no notifications or reversals.
  Corresponding record-level assertions passed vacuously.
- Recipient coverage checks apply to transactions with at
  least one financial notification and cannot independently
  detect transactions missing every required notification.
- Constraint and index metadata checks do not establish
  complete behavioural correctness.
- Notification failure fixtures depend partly on message text.
- Dedicated negative database constraint tests remain future work.
- Same-owner reversal notification and concurrent reversal
  notification retry scenarios require dedicated verification.
- Only GBP had non-zero persisted financial balances.
- These results do not establish production readiness,
  regulatory compliance or complete security assurance.

### 12. Important concepts for revision

- ACID transactions.
- Atomicity and rollback.
- Transactional consistency.
- Partial unique indexes.
- Composite indexes.
- Parameterised SQL.
- Idempotency.
- Customer-level authorisation.
- Failure injection.
- Regression testing.
- Vacuous truth in database assertions.
- Transactional outbox pattern.
- Eventual consistency.

### 13. Dissertation viva preparation

Question 1: Why must financial notifications use the existing
database transaction client?

Answer: To ensure financial changes and notification records
participate in the same transaction and share its commit
or rollback outcome.

Question 2: Why use a partial unique index?

Answer: To prevent duplicate financial notifications for a
customer and transaction without unnecessarily restricting
security or system notifications.

Question 3: What happens if notification creation fails?

Answer: The exception causes the enclosing database transaction
to roll back, preventing partial financial changes.

Question 4: Why use controlled failure injection?

Answer: To deliberately exercise failure paths and verify that
the system preserves financial consistency under tested faults.

Question 5: What is a vacuously true assertion?

Answer: An assertion that succeeds because no records exist
that could violate its condition.

Question 6: Why consider a transactional outbox in microservices?

Answer: It allows financial changes and an event record to be
committed atomically while supporting asynchronous notification
processing and reliable retry mechanisms.

Question 7: What is the difference between 82 tests and
246 successful verification executions?

Answer: There are 82 distinct tests and assertions executed
against three databases, resulting in 246 executions.

Question 8: Does passing every test establish production readiness?

Answer: No. Testing provides evidence within defined scenarios.
Further security, performance, resilience and regulatory
validation is required.
