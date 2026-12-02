# FinTrans Financial Ledger Implementation

## 1. Project Information

- Project: FinTrans Architecture Lab
- Implementation: Monolithic Architecture
- Database: PostgreSQL 17
- Development date: 2 December 2026
- Status: Database foundation verified
- Git checkpoint: 40f1383

## 2. Implementation Objective

The financial ledger provides a reliable accounting
foundation for processing financial transactions while
maintaining data consistency, financial integrity,
traceability and auditability.

The implementation uses double-entry accounting,
database-level validation and transactional controls.

## 3. Database Architecture

The database contains nine principal tables:

1. users
2. accounts
3. transactions
4. notifications
5. audit_logs
6. currencies
7. ledger_accounts
8. ledger_journals
9. ledger_postings

### Financial Ledger Components

- Ledger accounts represent financial assets
  and customer liabilities.
- Ledger journals represent accounting events
  associated with financial transactions.
- Ledger postings represent individual debit
  and credit entries.

Every completed transaction within the current
implementation requires exactly one journal
containing one debit and one credit of equal value.

## 4. Double-Entry Accounting Rules

### Deposit

- Debit: System clearing account.
- Credit: Customer liability account.

### Withdrawal

- Debit: Customer liability account.
- Credit: System clearing account.

### Internal Transfer

- Debit: Source customer liability account.
- Credit: Destination customer liability account.

Financial transactions must remain balanced within
their respective currencies.

## 5. Multi-Currency Support

The database supports eight currencies:

| Currency | Description | Decimal Places |
|----------|-------------|----------------|
| GBP | British Pound | 2 |
| USD | US Dollar | 2 |
| EUR | Euro | 2 |
| NGN | Nigerian Naira | 2 |
| CAD | Canadian Dollar | 2 |
| AUD | Australian Dollar | 2 |
| CHF | Swiss Franc | 2 |
| JPY | Japanese Yen | 0 |

Currency-specific validation prevents invalid
precision, unsupported currencies and incompatible
ledger postings.

PostgreSQL NUMERIC is used to preserve exact
financial arithmetic.

Currency support does not yet include completed
foreign exchange or international payment services.

## 6. Financial Integrity Controls

The database implements:

- Primary and foreign key constraints.
- Composite currency-aware foreign keys.
- Unique transaction idempotency keys.
- Deferred accounting constraint triggers.
- Mandatory accounting journals.
- Balanced debit and credit postings.
- Transaction-to-journal consistency validation.
- Immutable financial ledger records.
- Completed transaction protection.
- Currency precision validation.
- Active currency validation.
- Financial amount validation.

Deferred constraints allow related financial records
to be created within a single database transaction
before final integrity validation.

## 7. Database Security

The application uses a restricted PostgreSQL role
named fintrans_app.

Implemented controls include:

- Restricted ledger modification permissions.
- Restricted financial record deletion.
- Restricted table truncation.
- Restricted schema creation.
- Protected currency definitions.
- Protected system ledger account creation.
- Immutable audit records.
- Separation of application and database ownership.

The application role is not a PostgreSQL superuser.

Further least-privilege permission hardening
and application-level security testing are required.

## 8. Backup and Migration Strategy

The original database was backed up before
introducing the financial ledger.

Migration testing was performed using isolated
PostgreSQL databases.

The migration process included:

1. Creating a database backup.
2. Restoring the original database.
3. Verifying historical records and balances.
4. Creating the financial ledger structure.
5. Applying financial integrity constraints.
6. Creating currency reference records.
7. Creating system clearing accounts.
8. Creating customer liability accounts.
9. Migrating historical financial transactions.
10. Running automated verification.

The migration manifest was successfully executed
inside a single PostgreSQL transaction.

A failed migration rehearsal demonstrated that
uncommitted schema changes could be rolled back.

The original application database has not yet
received the ledger migrations.

## 9. Automated Verification Results

All 62 automated database tests and assertions
passed successfully.

| Test Suite | Passed | Total |
|------------|--------|-------|
| Ledger immutability | 6 | 6 |
| Journal integrity | 7 | 7 |
| Currency integrity | 12 | 12 |
| Application security | 15 | 15 |
| Posting currency integrity | 10 | 10 |
| Ledger balance verification | 6 | 6 |
| System reconciliation | 6 | 6 |
| Total | 62 | 62 |

Customer and system reconciliation reports were
also executed successfully.

The application security suite tested database
permissions using SET ROLE. It did not establish
end-to-end application authentication security.

## 10. Historical Migration Results

| Component | Record Count |
|-----------|--------------|
| Users | 2 |
| Customer accounts | 2 |
| Historical transactions | 16 |
| Supported currencies | 8 |
| System clearing accounts | 8 |
| Customer ledger accounts | 2 |
| Total ledger accounts | 10 |
| Accounting journals | 16 |
| Ledger postings | 32 |

All 16 historical transactions were successfully
represented in the double-entry ledger.

## 11. Customer Account Reconciliation

| Account | Operational | Ledger | Difference |
|---------|-------------|--------|------------|
| Current | GBP 60.00 | GBP 60.00 | GBP 0.00 |
| Savings | GBP 140.00 | GBP 140.00 | GBP 0.00 |
| Total | GBP 200.00 | GBP 200.00 | GBP 0.00 |

Both customer accounts reconciled successfully.

## 12. System Reconciliation

| Currency | Clearing | Liabilities | Difference |
|----------|----------|-------------|------------|
| GBP | 200.00 | 200.00 | 0.00 |
| USD | 0.00 | 0.00 | 0.00 |
| EUR | 0.00 | 0.00 | 0.00 |
| NGN | 0.00 | 0.00 | 0.00 |
| CAD | 0.00 | 0.00 | 0.00 |
| AUD | 0.00 | 0.00 | 0.00 |
| CHF | 0.00 | 0.00 | 0.00 |
| JPY | 0 | 0 | 0 |

All eight currencies reconciled successfully.

Separate negative reconciliation tests deliberately
introduced a GBP 10.00 balance discrepancy in an
isolated testing database.

Both customer and system reconciliation checks
detected the discrepancy.

The original test balance was subsequently restored
and reconciliation passed again.

## 13. Reproducibility

Migration entry point:

monolithic/database/migrations/apply_ledger_migrations.sql

Verification entry point:

monolithic/database/verification/run_all_verifications.sql

The verification runner must be executed against
an authorised testing database.

The current migration manifest is restricted to
fintrans_migration_test.

The verification suite contains fixture-specific
assertions and requires the appropriate test data.

## 14. Version Control

Repository:

https://github.com/Ayodejiadunbi/fintrans-architecture-lab

Database implementation commit:

40f1383

Committed implementation:

- 28 SQL files.
- 8,081 lines of migration and verification code.
- Successful GitHub push.
- Clean Git working tree at the checkpoint.

Environment credentials and database backups
are excluded from version control.

Preliminary staged-file credential checks found
no matching hardcoded secrets.

## 15. Research Relevance

The database implementation establishes a financial
integrity baseline for comparing monolithic and
microservices architectures.

Both architectures should preserve equivalent
financial rules and transaction semantics.

Future evaluation will investigate:

- Response time.
- Transaction throughput.
- Resource utilisation.
- Scalability.
- Concurrency behaviour.
- Fault tolerance.
- Financial consistency.
- Deployment complexity.

Performance measurements have not yet been collected.

## 16. Outstanding Implementation

- Node.js financial ledger integration.
- Automatic customer ledger account creation.
- Inter-customer transfers.
- Financial transaction reversals.
- Further database permission hardening.
- Foreign exchange conversion.
- International payment simulation.
- External payment provider integration.
- Customer support services.
- React frontend.
- Microservices architecture.
- Docker and Kubernetes deployment.
- AWS infrastructure.
- Monitoring and observability.
- Python-based research analysis.
- End-to-end security and performance testing.

## 17. Conclusion

The financial database foundation has been
successfully implemented and verified in an
isolated PostgreSQL environment.

All 62 automated tests and assertions passed,
with zero discrepancies in the tested financial
reconciliation reports.

This establishes a verified accounting foundation
for subsequent backend and distributed system
development.

FinTrans remains an academic development system
and is not currently approved for processing
real customer funds or production banking activity.