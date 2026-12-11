# Transaction receipt API

Authenticated customers can read `GET /api/receipts/:reference` as JSON or use `?format=pdf` for a downloadable PDF. A completed Banking transaction uses `FT-B-<transaction-id>`; an FX conversion or reversal uses `FT-X-<operation-id>`. Linked reversals carry the original receipt reference.

Amounts are projected directly from committed records. For domestic transfers, each participant sees only their own masked account. Unowned, unknown and incomplete records return 404. Responses use private, no-store caching. The receipt explicitly identifies the transfer as a simulation. Additional services can add projections using their committed transfer and reversal identifiers.

Paid remittances use `FT-R-<transfer-id>`. A full refund after a confirmed payout failure uses `FT-U-<transfer-id>`, with the original transfer identified separately. Connect funding uses the authoritative linked Banking transaction receipt. A failed provider event or unsettled transfer has no successful payment receipt.
