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
