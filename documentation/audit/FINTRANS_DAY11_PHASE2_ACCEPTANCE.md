# Day 11 Phase 2 acceptance

## Scope

The branch continues from `015a1d2`. Migration 056 adds owner-provisioned individual Pay authority assignments, conflict relationships, five-minute MFA checks and immutable named staff attribution. It gates the unchanged existing Pay function bodies. Migration 057 adds minimised operational workspaces, posting comparison and independently reviewed intake. Apply both after 055, in order. Migration 053 and all customer frontend files were preserved. [Authority design](../architecture/decisions/ADR-009-named-pay-staff-authority.md) · [API and permissions](../api/administration-portal.md)

## Isolated Mac setup

Import the bundled commit range in a sibling worktree. Back up the isolated demo using the existing Mac runbook. Apply 056 and 057 as its migration owner, then follow [Day 11 staff setup](../../admin-frontend/README.md). Use one `dispute` identity and a different `approver` identity. As the database owner, assign their corresponding capacities using staff UUIDs from your isolated provisioning records. Each executable assignment is audited.

```sql
SELECT administration.assign_pay_staff('<reviewer-staff-uuid>', 'reviewer', gen_random_uuid());
SELECT administration.assign_pay_staff('<approver-staff-uuid>', 'approver', gen_random_uuid());
```

Record verified employee/customer conflicts under `administration.staff_customer_conflicts` before granting financial authority. Use synthetic identities and evidence during review. Keep backend, staff login and factor configuration private. Staff bearer tokens must never be recorded in request or database parameter logs.

## Workflow boundaries

- Merchant settlement and merchant-funded refund authorisation still require the merchant's own credentials and existing controls. Staff can investigate status and complete independent review and approval where the existing Pay workflow allows it.
- KYC and AML recommendations record simulated, role-separated decisions. They do not change authoritative flags, risk classification, regulatory eligibility or account availability. Synthetic evidence UUIDs are references, with evidence verification remaining an authorised human process.
- Banking reversal investigation is request and independent review only. Existing reversal execution remains separate. Fraud intake, merchant management, treasury and current Pay posting views are read-only. The posting view compares existing rows using the institutional posting specification. Independent SQL reconciliation also checks completeness, control balances and held funds.
- One request per target is supported for onboarding and reversal recommendations. Resubmission after correction requires a versioning policy. Staff credential recovery remains gated on approved identity proof and a separately authorised, verified handoff. No public staff recovery endpoint was added.
- Only the customer gateway test harness exists in this checkout. Actual gateway parity was not available for verification.

## Verified results

- Clean PostgreSQL 17 bootstrap applied every migration through 057. Syntax, whitespace and migration 053 preservation checks passed.
- The named Pay version of the platform acceptance suite passed with real staff MFA. It exercised wrong-capacity and missing-step-up denial, unassigned staff, customer tokens, direct legacy PostgreSQL calls, a declared participant conflict, split precision, restricted-credit rollback, duplicate approval and named audit transitions. A funded retry posted the original obligation after insufficient funds. Both refund-versus-Banking-debit lock orderings passed with the staff connection and the customer runtime connection. The first race smoke counted only the customer runtime in its lock probe. The final probe checked both roles.
- The independent onboarding recommendation and reversal intake were recorded and approved without changing customer eligibility or executing a reversal. Legacy platform acceptance, Day 7 Foundations and the Phase 1 staff security regression passed separately.
- Chromium exercised a full protected split from named staff review to independent approval using actual MFA. Both views passed axe and horizontal-overflow checks at 320, 375, 390, 768, 1024 and 1440 px. The four desktop/mobile screenshots show synthetic cases. Post-settlement refund and merchant settlement were verified through their APIs. Browser acceptance of those journeys remains open.
- Both frontend production builds passed. The portal suite passed 2 of 2 tests. Customer frontend tests passed 15 of 17, with the two gateway-dependent tests skipped. All three dependency audits reported zero known vulnerabilities.
- Customer reconciliation matched 2,332 account balances. All six clearing checks passed across 24 currencies. The independent Pay verifier reconciled captures, payables, protected holds and allowances. The restricted staff projection returned 24 currencies and zero mismatched existing Pay postings.

Evidence is recorded under `/workspace/.fintrans-evidence/day11-phase2/`. The fixture databases were isolated. No production migration, host configuration change or publication was made.


## 15 December 2026 — Independent Mac acceptance verification

### Environment and provenance

- Review branch: `review/day11-phase2-c87c09a`.
- Verified source checkpoint: `c87c09a`.
- Development environment: local Mac and VS Code.
- Isolated PostgreSQL 17 Docker container: `fintrans-day11-test`.
- Database: `fintrans_day11_test`.
- Host database port: 55434.
- Internal PostgreSQL port: 5433.
- Clean database migration replay completed through 057.
- Existing customer and administration demonstration environments
  were preserved.
- Synthetic identities only. No real customer funds or personal
  financial information were used.

### Database security verification

- Separate customer and staff runtime database identities verified.
- Staff login uses SCRAM-SHA-256 authentication.
- Runtime roles have no superuser, database creation, role creation,
  replication or row-level security bypass privileges.
- Customer and staff schema, table, column and function privileges
  were inspected.
- Inspected 115 SECURITY DEFINER functions for ownership,
  execution privileges and explicit search paths.
- Customer and staff authentication configuration passed 18
  environment validation checks.
- MFA and transaction PIN requirements remained enabled.
- No authentication secrets or session digests were printed
  during the verification commands.

### Automated administration integration test

Executed:

`node --test tests/integration/day11-admin.test.js`

Results:

- Tests: 1.
- Passed: 1.
- Failed: 0.
- Cancelled: 0.
- Skipped: 0.
- Test duration: 265656.402875 milliseconds.
- Overall execution duration: 356883.756833 milliseconds.

The integration test passed staff/customer isolation,
permission enforcement, session lifecycle and independent
approval assertions.

The unusually long execution duration requires investigation.
This run is not a dissertation performance benchmark.

### Administrative audit verification

| Event | Occurrences |
|---|---:|
| denied | 6 |
| login | 4 |
| login_failed | 14 |
| logout | 1 |
| step_up | 2 |
| step_up_failed | 1 |
| suspension_approved | 1 |
| suspension_requested | 1 |
| Total | 30 |

The recorded event distribution is consistent with the
integration test. Audit counts alone do not establish
complete audit integrity or immutability.

### Final session verification

Verified at 2026-12-15 14:50:25.500631 UTC:

| Classification | Count |
|---|---:|
| Total staff sessions | 4 |
| Revoked sessions | 2 |
| Expired sessions | 2 |
| Potentially active sessions | 0 |

The remaining security staff session expired naturally under
the configured ten-minute inactivity limit.

The operations staff session exceeded the thirty-minute
absolute lifetime.

No manual session deletion or revocation was performed
during the final verification.

Explicit automated test session cleanup remains an
engineering improvement.

### Post-test financial database verification

| Database records | Before test | After test |
|---|---:|---:|
| Users | 1 | 2 |
| Customer accounts | 0 | 0 |
| Banking transactions | 0 | 0 |
| Ledger accounts | 288 | 288 |
| Ledger journals | 0 | 0 |
| Ledger postings | 0 | 0 |
| Staff | 0 | 4 |
| Staff sessions | 0 | 4 |

All 24 currencies retained 12 system ledger accounts
and 12 distinct system account classifications per currency.

Total system ledger accounts: 288.

Duplicate system account classifications: 0.

The ledger account constraints, currency foreign keys,
unique indexes and financial protection triggers were
inspected.

These results establish structural and record-count
consistency for the isolated test. They do not establish
complete funded financial reconciliation.

### Outstanding engineering and security requirements

- Improve explicit automated staff session cleanup.
- Investigate the administration integration test duration.
- Run the legacy administrator concurrency test in its
  separately authorised fixture database.
- Resolve the migration 060 staff authentication boundary
  security findings in the separate development workstream.
- Keep migrations 061 and 062 paused until the applicable
  security acceptance gate is satisfied.
- Complete outstanding merchant settlement and settled-refund
  browser acceptance.
- Verify actual microservices gateway parity.
- Complete production-equivalent deployment security,
  staff recovery and operational acceptance.

### Acceptance decision

The independent Mac administration integration test and
associated database verification passed for checkpoint
`c87c09a` and migrations through 057.

This is limited technical acceptance of the named isolated
verification exercise. It is not full Day 11 acceptance,
production security approval, or approval to process
real customer funds.

No application source code or database migrations were
changed during the final verification and documentation
exercise. No publication or merge was performed.
