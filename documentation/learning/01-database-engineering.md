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
