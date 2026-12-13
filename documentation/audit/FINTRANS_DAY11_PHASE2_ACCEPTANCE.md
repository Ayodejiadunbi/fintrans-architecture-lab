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
