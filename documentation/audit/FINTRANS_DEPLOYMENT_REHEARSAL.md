# Isolated deployment rehearsal and publication review

11 December 2026. The rehearsal used a disposable PostgreSQL 17 clone of the synthetic integration database, temporary SCRAM credentials, an ephemeral TLS certificate, verified client trust and a loopback proxy and alert sink. It did not change the owner's PostgreSQL configuration or use chargeable infrastructure.

| Control | Result |
|---|---|
| Role-specific SCRAM and TLS | PostgreSQL owner, application, FX administration, callback and recovery operator probes negotiated TLS 1.3 with certificate verification, accepted the assigned password and rejected incorrect and missing passwords. Seven effective HBA rules used SCRAM. The earlier independent TLS test rejected plaintext and an untrusted CA. |
| Database privilege boundaries | Application balance writes, direct approval, callback execution and grant table reads remained disallowed. The recovery operator had approval authority without password-hash access. |
| Trusted client addresses | Tested a proxy identified by its exact loopback source CIDR. The proxy replaced incoming forwarded addresses. The intended client hit the shared threshold, the second client used a separate budget, and the direct request could not change its bucket by providing a forwarded address. |
| Shared throttle maintenance | A bounded expiry cleanup deleted a seeded expired row, preserved the active denial row and denied direct cleanup by the application role. |
| Monitoring and delivery | A redacted 429 event passed a synthetic alert rule, reached a local HTTP sink and was acknowledged. Production collector configuration, alert thresholds and recipient acknowledgement still require target-specific verification. |
| Regression and reconciliation | Five focused suites passed with zero failures and zero skips over the TLS-only database. This covered merchant/payment, remittance/account recovery, FX quotations, FX settlement and shared controls. Reconciled 947 customer balances, six system assertions across 24 currencies, 102 FX operations, merchant holds and allowances, and Remittance/Connect books. |

The first rehearsal encountered a missing certificate trust root in the direct test harness clients. The final run supplied the disposable CA to those clients while keeping verification enabled. The clone was removed. Evidence and reproducible commands are in `/workspace/.fintrans-evidence/deployment-entry/`. Use the target DNS name and approved issuer, exact proxy network and trusted ingress, scheduled bounded cleanup, real alert destination and least-privilege identities in the next deployment check. No formal benchmark ran.

## Publication review

Live `origin/develop` resolved to `d18851837e0ddee2aa0bcaef1cd6cd1870a10bb2`, an ancestor of `1dc0c94` and `ae1ffc1`. The proposed range contains those two commits and is a fast-forward. The working tree was clean at the start of the review. The reviewed range adds migrations 032–036 and modifies none of the previously tracked migrations. Git whitespace validation passed. The earlier security completion and entry manifests verified, and the reviewed diff returned zero recognisable credential matches in the targeted secret-pattern scan. Pending handover updates are local edits outside the proposed range.

Publication requires explicit owner approval to update `origin/develop` through `ae1ffc1`. Reconfirm the live hash and ancestry immediately before publication. Main remains outside the change.

[Research approval](FINTRANS_RESEARCH_BASELINE_APPROVAL.md) · [Frontend mapping](../frontend/FINTRANS_INITIAL_SCREEN_API_MAP.md) · [Backend packages](FINTRANS_BACKEND_PACKAGE_SEQUENCE.md)
