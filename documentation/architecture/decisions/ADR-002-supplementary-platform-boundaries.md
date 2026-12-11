# ADR-002 — Supplementary platform boundaries

## Status

Approved product scope. Implementation follows the Day 6 gates. Detailed service contracts and deployment design await engineering review.

## Boundaries

The [supplementary requirements](../../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) define three capabilities shared across the existing platform.

- The Help Centre owns support cases and communications. FinTrans AI can supply first-line guidance and hand off authorised context. Financial authorisation stays within the approved financial workflow.
- The receipt engine builds immutable records from committed financial transactions. Retries use stable receipt identifiers. Refund and reversal receipts link to the original record.
- FinTrans Connect funding consumes verified, deduplicated adapter confirmations. Any balance movement stays within the atomic financial ledger boundary.

Keep PDF and email delivery, support communication and external adapter calls outside core database transactions. Evaluate reliable asynchronous delivery and replay handling before selecting the implementation. Both architectures must offer equivalent behaviours and controls. Controlled simulations remove third-party variability from formal workloads.

The delivery order is to clear the Day 6 gates, implement the required monolithic paths and approved interface integrations, then verify microservices equivalence before feature freeze. Escalate any conflict with the protected research and dissertation windows to the project owner.
