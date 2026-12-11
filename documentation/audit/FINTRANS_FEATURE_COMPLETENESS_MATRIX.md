# Feature completeness matrix

[Approved product registry](../governance/FINTRANS_PRODUCT_REGISTRY.md) and [supplementary scope](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) remain authoritative. Each row tracks backend coverage. Frontend and microservices are pending for all products at this checkpoint.

| Product or shared service | Approved features and current status | Implementation and evidence |
|---|---|---|
| FinTrans Banking | Verified simulation for accounts, balances, deposits, withdrawals, domestic transfers, reversals, limits, notifications, reconciliation and history. Savings accounts are partially implemented. | [Banking migrations and tests](../../monolithic) · [Day 6 evidence](../../PROJECT_PROGRESS.md) |
| FinTrans Connect | Partially implemented. Verified simulated corridor discovery, beneficiaries, quotes, initiation, signed bank and mobile-money payout, failed payout and full refunds. Funding tests cover internal Banking settlement and signed domestic-bank, Apple Pay and Google Pay simulator outcomes. Live rails and approved bill integrations remain open. | [Remittance API](../api/remittance.md) |
| FinTrans Express | Not implemented. Professional and global money transfers and their transaction controls remain open. | [Product registry](../governance/FINTRANS_PRODUCT_REGISTRY.md) |
| FinTrans Global Finance | Verified simulation for rate administration, FX quotes, simulated treasury, currency conversion and reversal. Functional-currency valuation remains open. | [FX accounting](../architecture/decisions/ADR-003-fx-accounting-proposal.md) |
| FinTrans Pay | Not implemented. Checkout, gateway and payment engine, wallet, links, QR, invoicing, recurring and subscription charges, merchant payments and accounts, developer APIs, refunds, disputes, chargebacks, fraud controls, settlement and protected purchases and business payments remain open. | [Product registry](../governance/FINTRANS_PRODUCT_REGISTRY.md) |
| FinTrans Cards | Not implemented. Card lifecycle, controls and settlement remain open. | [Product registry](../governance/FINTRANS_PRODUCT_REGISTRY.md) |
| FinTrans Insights | Not implemented. Reporting and financial analytics remain open. | [Product registry](../governance/FINTRANS_PRODUCT_REGISTRY.md) |
| FinTrans AI | Not implemented. Customer assistance, safe responses and escalation remain open. | [Supplementary requirements](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) |
| Help Centre | Not implemented. AI support, human escalation, tickets, case tracking, live chat, email, telephone, website and fraud reporting remain open. | [Support acceptance criteria](../testing/supplementary-acceptance.md) |
| Receipts | Partially implemented. Banking, FX, Connect and settled or refunded remittance JSON and PDF receipts use committed records. Future services, email, printing and device sharing remain open. | [Receipt API](../api/receipts.md) |
| Identity and security | Partially implemented. Password hashing, JWT identity, revocable sessions and per-process authentication throttling. TOTP enrolment, revocation and PIN step-up are verified. Factor recovery, mandatory deployment policy, distributed throttling, advanced fraud and production review remain open. | [Security audit](FINTRANS_SECURITY_AUDIT.md) |
