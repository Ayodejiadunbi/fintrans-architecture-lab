# Supplementary API contract requirements

These are planned behaviours for both architectures. Route paths and detailed OpenAPI schemas are pending.

| Capability | Contract and authorisation |
|---|---|
| Support | Authenticated customers create, track and reply to their cases, upload supporting documents and request human assistance. Staff actions require role-based authorisation and audit records. |
| Receipts | Authorised customers view, search, download and request delivery for receipts derived from committed transactions. Retries return the same financial receipt. Refunds and reversals have linked receipts. |
| Connect funding | The customer checks method eligibility, obtains fees, initiates funding and tracks status. A verified, deduplicated adapter confirmation advances settlement. Successful settlement generates the balance movement, notification and receipt through the appropriate workflows. |

See the [full approved requirements](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md).
