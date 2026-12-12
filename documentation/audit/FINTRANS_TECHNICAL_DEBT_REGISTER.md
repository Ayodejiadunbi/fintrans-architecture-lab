# Technical debt register

| Debt | Impact | Follow-up |
|---|---|---|
| Shared application DB identity | Controlled routines trust the API to supply verified user UUIDs. | Evaluate authenticated identity binding and separate authorisation paths for monetary capabilities. |
| In-memory rate limiting | Effective per process. Several instances or a restart reduce coverage. | Use a shared limiter and verify trusted proxy configuration. |
| Session retention | Revoked and expired sessions remain in PostgreSQL for now. | Agree retention and implement bounded scheduled cleanup. |
| Short-lived workspace evidence | Raw logs are currently archived on the cloud workspace filesystem. | Preserve in an approved private evidence store with hashes and access controls. |
| Factor key rotation and recovery | Supervised simulated recovery supports factor replacement. Existing encrypted factors depend on the configured key. | Implement key rotation, throttle operations and production recovery operations. |
| Rich receipt delivery | PDF uses a dependency-free structured layout. | Validate accessibility, international typography and future delivery channels. |

The approved protected-release decision currently comes from the authenticated purchaser. Delivery integrations, delegated approval, milestone sequencing and dispute recovery require their own authenticated evidence model. Pay emits immutable single-currency postings with a shared chart; unified reporting across all posting families remains a follow-up.

[Security entry gate verification](FINTRANS_SECURITY_ENTRY_GATE.md)

The registration postcode adapter is intentionally fictional and UK-only. Production provider governance, international address formats, expanded telephone metadata coverage and independent verification for trusted secondary contacts remain open. Pre-verification identity details are memory-only. The approved logo remains until the owner selects a proposal. [Registration acceptance](../frontend/FINTRANS_REGISTRATION_CONTACT_ACCEPTANCE.md)
