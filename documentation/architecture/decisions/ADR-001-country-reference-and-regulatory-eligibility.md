# ADR-001 — International Country Reference and Regulatory Eligibility

## Status

Approved — implementation pending.

## Date

8 December 2026

## Decision authority

Ayodeji Sunday Adunbi — Project Owner.

## Context

FinTrans Global requires international geographical reference
data to support its multi-currency financial architecture,
international payments, remittance and regulatory eligibility.

The verified Day 6 database baseline contains 24 active
currencies, including 17 African currencies.

Dedicated countries and country_currencies tables have
not yet been implemented.

## Alternatives considered

1. Maintain country information directly in application code.
2. Register only countries associated with supported currencies.
3. Maintain comprehensive international country reference data
   independently of supported currencies and regulatory eligibility.

## Decision

Adopt alternative 3.

Maintain comprehensive ISO 3166-1 country and territory
reference data, targeting all 249 officially assigned entries,
subject to authoritative dataset verification.

Preserve the existing 24 supported currencies.

Introduce many-to-many relationships between countries
and supported currencies.

Separate geographical reference data from regulatory
eligibility, payment corridors and commercial availability.

Apply default-deny regulatory eligibility.

## Proposed database architecture

- countries: authoritative country and territory reference data.
- currencies: existing supported currency reference data.
- country_currencies: many-to-many country-currency relationships.
- Regulatory eligibility: separate controlled policy structures.

Detailed schema definitions and regulatory policy structures
require implementation-stage validation.

## Rationale

- Supports international expansion without geographical redesign.
- Accommodates countries sharing currencies.
- Supports countries associated with multiple currencies.
- Separates geographical identity from financial authorisation.
- Improves data integrity and maintainability.
- Supports equivalent datasets across both research architectures.

## Security and financial integrity

- Restrict application access to authorised read-only reference data.
- Introduce changes through controlled forward database migrations.
- Preserve completed migrations and existing financial constraints.
- Preserve double-entry accounting and immutable ledger records.
- Record authoritative dataset sources, versions and provenance.
- Country registration does not authorise financial transactions.

## Research implications

Both monolithic and microservices architectures must use
equivalent country reference datasets and regulatory policies.

Maintain comparable workloads and experimental conditions.

Do not assume that this architectural decision improves
performance without experimental evidence.

## Consequences and trade-offs

Benefits:

- Improved international extensibility.
- Consistent geographical reference data.
- Clear separation of regulatory and commercial eligibility.

Costs and risks:

- Additional database relationships and validation requirements.
- Ongoing reference dataset maintenance.
- Increased regulatory policy complexity.
- Potential schedule impact requiring review.

## Governance

This decision supplements the existing master specification
and governance requirements.

Preserve all eight approved FinTrans applications,
existing functionality, branding and financial safeguards.

Only the project owner may authorise amendments.

## Verification requirements

- Verify the authoritative country dataset.
- Verify preservation of all 24 supported currencies.
- Verify country-currency relationship integrity.
- Verify application-role permissions.
- Verify default-deny regulatory eligibility.
- Execute automated regression and database integrity tests.
- Maintain functional equivalence across both architectures.

## Implementation status

Approved and documented.

Database migrations, dataset validation, regulatory policy
implementation and automated verification remain pending.

## Related documents

- AGENTS.md
- MASTER_PROJECT_SPECIFICATION.md
- documentation/governance/FINTRANS_GOVERNANCE_POLICY.md
- documentation/governance/FINTRANS_PRODUCT_REGISTRY.md
- documentation/governance/FINTRANS_COUNTRY_REFERENCE_LAW.md
