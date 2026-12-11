# Approved dissertation baseline and product scope

The project owner approved FinTrans Banking as the primary measured workload on 11 December 2026, conditional on successful functional equivalence and deployment verification. [Original proposal](FINTRANS_RESEARCH_BASELINE_PROPOSAL.md)

| Primary benchmark parameter | Approved value |
|---|---|
| Dataset | 1,000 synthetic customers, two GBP accounts each, £1,000 opening balance per account through ledger postings |
| Request mix | 40% balance reads, 20% history reads, 20% domestic transfers, 10% deposits and 10% withdrawals |
| Load levels | 50, 100, 250, 500 and 1,000 concurrent users |
| Repetitions | Three per level for each architecture, 30 core runs total |
| Run windows | 2-minute ramp, 3-minute warm-up and 10-minute measurement, subject to pilot validation |
| Equivalence | Same financial and security rules, datasets, infrastructure resources, connection budgets, request pacing and evidence collection |

Before measurement, pilot the real MFA/PIN, shared throttling and regulatory policies on both architectures. Record 429s and policy denials separately from unexpected errors. Verify that each virtual user maps to the intended customer and that account, IP and service limits produce comparable behaviour. In particular, the existing PIN budget admits eight checks per minute per authenticated customer across protected operations. With 40% monetary writes, 20 total requests per minute per customer is the nominal mean-rate ceiling for the proposed mix. Bursts and regulatory allowances can lower the practical rate. Start with realistic pacing and exclude login and seeding from the measurement period. Any revised benchmark policy or pacing must be explicitly recorded and used identically across architectures. Preserve workload hashes, raw samples, telemetry, ordering, reconciliation and excluded runs.

Supplementary scope is approved and reported separately. FX and remittance performance require verified parity and available time. Remittance reports submission and asynchronous completion separately. Notification studies measure delivery latency and duplicate suppression. Reversal, financial consistency and controlled recovery verification remain mandatory. The architecture comparison must report the observed outcomes.

## Two acceptance tracks

**Dissertation readiness** requires the approved primary workload, representative supplementary scenarios as described above, equivalent contracts and financial outcomes, a deployment and pilot pass, versioned data and scripts, and auditable evidence. Maintain the 29 December 2026 parity decision and 17 January 2027 provisional submission.

**Simulated product completeness** requires all approved customer and administrative workflows, backend and frontend acceptance, security controls and reconciled outcomes in both architectures. The eight applications remain FinTrans Banking, FinTrans Connect, FinTrans Express, FinTrans Global Finance, FinTrans Pay, FinTrans Cards, FinTrans Insights and FinTrans AI, in that order. Help Centre, Security Centre, receipts and other shared services remain mandatory. The target is to complete all eight simulations before submission wherever feasible. Raise any conflict and obtain explicit owner approval before deferring a requirement. Research readiness cannot close product acceptance. [Feature matrix](FINTRANS_FEATURE_COMPLETENESS_MATRIX.md) · [Remaining packages](FINTRANS_BACKEND_PACKAGE_SEQUENCE.md)
