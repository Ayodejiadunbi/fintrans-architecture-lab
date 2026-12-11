# Supplementary acceptance tests

Status is planned. Use the same synthetic inputs, observable outcomes and security assertions in both architectures.

| Capability | Required verification |
|---|---|
| Help Centre | Desktop and mobile discovery across all eight applications and the official website. Direct human contact, AI escalation with authorised context, customer case tracking, staff least privilege and audited case handling. Verify that unauthorised case access and AI attempts to collect secrets or authorise financial actions are denied. |
| Receipts | Coverage for every applicable transaction type. Verify authoritative values, precision, masking, ownership, authenticity, PDF and delivery actions, and idempotency across retries. Pending, failed and rolled-back operations cannot produce proof of success. Refund and reversal receipts link to the original. |
| Connect funding | Exercise all four funding methods, eligibility denials, fee and status responses, simulated callback authentication, duplicate and replay handling, insufficient settlement conditions, refunds and reconciliation. Assert exactly one ledger-backed credit after verified settlement. |

The [approved supplementary requirements](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) define detailed expected behaviour. Run formal workload comparisons with controlled external adapters.
