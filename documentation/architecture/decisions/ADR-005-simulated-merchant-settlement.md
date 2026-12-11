# ADR-005 — Simulated merchant settlement and card backing

The owner approved dedicated merchant payables and protected-funds holds, release on an authenticated delivery or milestone decision, and cards backed by an owned funded account with no credit facility.

- A checkout has immutable currency, amount, merchant, mode, expiry and idempotency key. Authenticated customers can retrieve the terms. The payout seller must hold an active merchant record provisioned by the database operator.
- Capture uses the established account record and cumulative policy usage table with distinct merchant, protected-payment and card service codes. It checks payer and merchant eligibility, currency, precision and available funds. The database locks checkout, account and card as applicable. Capture moves a customer liability into a merchant payable or a protected hold, and marks the checkout used atomically.
- A protected buyer explicitly attests a delivery or milestone decision and supplies a reference. The database records which payer made the decision and moves the hold to a merchant payable. Shipment verification, delegated sign-off and challenge procedures remain future work.
- The merchant may settle to an owned, eligible same-currency account or issue a full refund before settlement. A terminal action is unique. Refund preserves the original payment and allowance consumption. After settlement a dispute or refund needs an explicitly authorised funds recovery workflow.
- Simulated cards are opaque UUIDs and have no PAN, CVV, network connection or credit. A card capture executes against its linked funded account, requires active card eligibility and applies the card's daily spending limit.

The immutable posting table records exactly one debit and one credit for each single-currency event, using the established chart. A deferred constraint checks the derived accounts and exact amount. The SQL verification reconstructs payables, protected holds and period allowances. Merchant fees, external settlement, chargebacks and issuer settlement are outside this slice.
