# Commercial readiness

Current decision is **simulation only**. Engineering tests demonstrate specified behaviours in isolated databases. Commercial release remains gated on licensed payment providers, regulatory and sanctions review, jurisdiction-specific permissions, KYC/AML operations, settlement and safeguarding, penetration testing, privacy assessment, incident response, monitoring, support coverage, data recovery exercises and owner sign-off.

| Readiness gate | Current disposition |
|---|---|
| Functional scope and platform parity | Partial monolith coverage. Frontend, external providers and microservices remain pending. |
| Settlement and liquidity | Verified simulated Banking and FX. Bank and mobile-money simulation payouts, internal and external Connect settlement and the failed-payout refund passed. Live provider settlement and operational payout reconciliation remain open. |
| Security controls | Partial. Enrolled MFA and transaction PINs passed. Mandatory factor policy, recovery, distributed protection and independent manual review remain open. |
| Operations and compliance | Commercial readiness unverified. No real funds or live provider credentials are authorised. |

The acceptance package demonstrates captured and protected payments, funded simulated cards and scoped staff case operations. Real merchant onboarding, shipment evidence, regulatory approvals, scheme/provider certification and independently verified security operations remain launch gates. See [acceptance status](FINTRANS_BACKEND_ACCEPTANCE_REPORT.md).

Professional onboarding currently covers the isolated personal simulator. Commercial identity/address evidence, legally reviewed notices, native and WebAuthn credential lifecycle, external contact delivery, retention, KYB, suspicious-login monitoring and target credential checks remain open. [Registration ADR](../architecture/decisions/ADR-007-verified-personal-registration.md)
