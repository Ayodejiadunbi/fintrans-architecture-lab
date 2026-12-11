# Supplementary platform security requirements

These controls support the [approved supplementary requirements](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md). Implementation and verification are pending.

- **Support** requires object-level authorisation on cases, attachments and transaction context. Limit staff access by role, record sensitive administrative activity in immutable audit records, and use centrally configured contact details. AI may use approved knowledge and authorised context. Financial actions require the established authentication, authorisation and human review.
- **Receipts** require ownership checks, masked account data, immutable financial fields and an authenticity mechanism that minimises disclosure. Verify access again for PDFs, email and sharing. Pending operations may issue acknowledgements. Only committed successful operations issue successful payment receipts.
- **Funding** requires eligible methods, KYC/AML, transaction limits, authenticated confirmation, verified callbacks, replay protection and settlement reconciliation. Wallet adapters handle tokenised payment data. Only authoritative settlement can initiate an atomic credit. External payment integrations remain simulated until separately authorised.
