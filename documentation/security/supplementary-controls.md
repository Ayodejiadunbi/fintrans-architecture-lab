# Supplementary platform security requirements

These controls support the [approved supplementary requirements](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md). Implementation and verification are pending.

- **Support** requires object-level authorisation on cases, attachments and transaction context. Limit staff access by role, record sensitive administrative activity in immutable audit records, and use centrally configured contact details. AI may use approved knowledge and authorised context. Financial actions require the established authentication, authorisation and human review.
- **Receipts** require ownership checks, masked account data, immutable financial fields and an authenticity mechanism that minimises disclosure. Verify access again for PDFs, email and sharing. Pending operations may issue acknowledgements. Only committed successful operations issue successful payment receipts.
- **Funding** requires eligible methods, KYC/AML, transaction limits, authenticated confirmation, verified callbacks, replay protection and settlement reconciliation. Wallet adapters handle tokenised payment data. Only authoritative settlement can initiate an atomic credit. External payment integrations remain simulated until separately authorised.

## Personal registration and password changes

The simulator enforces atomic contact proof before direct API registration, post-PIN account-opening eligibility, normalised password policy and session revocation on password change. Mailpit is local-only and mobile verification is simulated privately. Live provider delivery, complete breached-password data, key rotation, draft cleanup and device credentials require additional acceptance. [Registration ADR](../architecture/decisions/ADR-007-verified-personal-registration.md)

Registration step validation and fictional address lookup use same-origin POST bodies. Optional telephone data is encrypted in the existing received profile and never supplies recovery or verification. Legacy financial fixtures seed users through isolated owner connections only. Migration 050's runtime INSERT restrictions and the Mac strict-email and SMTP remediation remain in force. [Contact verification](../frontend/FINTRANS_REGISTRATION_CONTACT_ACCEPTANCE.md)
