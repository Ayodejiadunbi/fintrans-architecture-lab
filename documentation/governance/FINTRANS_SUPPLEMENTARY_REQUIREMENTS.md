# FINTRANS GLOBAL — MANDATORY SUPPLEMENTARY FUNCTIONAL REQUIREMENTS

These requirements extend the master engineering handover and must be incorporated into the permanent project specification, product registry, frontend requirements, architecture and automated testing.

## 1. FinTrans Help Centre — Intelligent Customer Support

The Help Centre must be accessible throughout FinTrans Global, including all eight applications, desktop interfaces, mobile interfaces and the official FinTrans website.

It is a shared platform service, not a ninth FinTrans application.

### AI-powered first-line customer support

Integrate FinTrans AI into the Help Centre to provide 24/7 first-line assistance for routine enquiries, including:

- Account management guidance.
- Transaction status enquiries.
- Transfer tracking.
- Exchange rate explanations.
- Transaction fees.
- Receipt retrieval.
- Payment guidance.
- Card management guidance.
- Application navigation.
- Frequently asked questions.
- Password recovery guidance.
- Troubleshooting common application problems.
- General financial service information.

The AI should use an approved FinTrans knowledge base and authorised customer information where appropriate.

### Intelligent escalation to human support

When an enquiry becomes complex, sensitive, unresolved or requires human intervention, FinTrans AI must offer to transfer the customer to an appropriate human support representative.

Customers must also be able to request human assistance directly without being forced to complete an AI conversation.

Escalation categories include:

- Missing funds.
- Failed or delayed transfers.
- Unauthorised transactions.
- Suspected fraud.
- Account restrictions.
- Payment disputes.
- Refund requests.
- Protected purchase disputes.
- Merchant payment problems.
- KYC/AML verification issues.
- Formal complaints.
- Complex technical problems.
- Vulnerable customer support.

Transfer the relevant conversation history, case reference and authorised transaction information to the human representative so that customers do not unnecessarily repeat their enquiries.

### Customer support channels

Customers must be able to contact FinTrans through:

1. AI-powered in-app chat.
2. Live human support chat.
3. Customer support email.
4. Telephone support.
5. Official FinTrans website.
6. Website contact forms.
7. In-app support tickets.
8. Formal complaints submission.
9. Emergency fraud reporting.

Support contact details must be centrally configurable.

Do not invent operational telephone numbers, email addresses or website domains. Use clearly identified development placeholders until official details are approved.

### Customer support dashboard

Develop a secure staff-facing support dashboard with:

- Customer support tickets.
- AI-escalated conversations.
- Ticket assignment.
- Case prioritisation.
- Conversation history.
- Transaction references.
- Customer communication.
- Internal support notes.
- Complaint management.
- Fraud escalation.
- Case resolution.
- Support performance reporting.
- Role-based access control.
- Immutable security and administrative audit records where appropriate.

### Customer case tracking

Customers must be able to:

- View their support requests.
- Obtain a unique case reference.
- Track case status.
- Receive case updates.
- Submit supporting documents securely.
- Respond to support messages.
- Review resolved cases.
- Reopen unresolved cases where appropriate.
- Provide customer satisfaction feedback.

### AI customer support security

FinTrans AI must never:

- Request passwords, transaction PINs or OTPs.
- Reveal authentication secrets.
- Independently authorise transactions.
- Approve refunds or release protected funds.
- Modify financial balances.
- Override regulatory restrictions.
- Make unauthorised account changes.
- Expose another customer's information.

Sensitive operations must require appropriate authentication, authorisation and human review.

Human support representatives must also operate under strict least-privilege permissions.

## 2. Universal FinTrans Transaction Receipt Engine

Every FinTrans application that initiates, processes or completes financial transactions must support appropriate transaction receipts.

Implement a shared receipt engine rather than duplicating receipt generation logic across applications.

### Receipt coverage

Generate receipts for applicable financial operations, including:

- Deposits.
- Withdrawals.
- Domestic transfers.
- International transfers.
- International remittance.
- Currency conversions.
- Mobile money transfers.
- Bill payments.
- Merchant payments.
- Online checkout payments.
- QR payments.
- Payment links.
- Invoice payments.
- Subscription payments.
- Savings transactions.
- Card transactions.
- Protected purchases.
- Protected business payments.
- Refunds.
- Transaction reversals.
- Merchant settlements.
- Account funding transactions.

### Receipt information

Each receipt must contain the relevant information for its transaction type:

- FinTrans Global branding and logo.
- FinTrans application name.
- Unique receipt reference.
- Unique transaction reference.
- Transaction date and time.
- Transaction type.
- Sender information where appropriate.
- Recipient information where appropriate.
- Masked account details.
- Transaction amount.
- Source currency.
- Destination currency where applicable.
- Exchange rate where applicable.
- Transaction fees.
- Total amount charged.
- Amount received.
- Payment method.
- Transaction status.
- Transfer or payment purpose where appropriate.
- Related original transaction reference for refunds and reversals.
- Customer support access information.
- Simulation notice for research prototype transactions.

Never expose complete card credentials, authentication secrets or unnecessary personal information.

### Receipt functionality

Customers must be able to:

- View receipts immediately after successful transactions.
- Retrieve historical receipts.
- Download receipts as PDF documents.
- Share receipts through supported device sharing functionality.
- Send receipts by email.
- Print receipts.
- Search receipts using transaction references.
- Access receipts from transaction history.
- Verify receipt authenticity through an appropriately secured verification mechanism.

### Receipt integrity

Receipts must be generated from authoritative, committed transaction records.

Enforce:

- Unique receipt identifiers.
- Idempotent receipt generation.
- Ownership verification.
- Immutable original financial receipt information.
- Secure receipt storage and retrieval.
- Protection against receipt manipulation.
- Auditable receipt generation.
- Accurate transaction status.
- Currency-specific precision.

Pending transactions may generate acknowledgements but must never generate misleading proof of successful payment.

Failed or rolled-back transactions must not generate successful transaction receipts.

Refunds and reversals must generate separate linked records without overwriting the original receipt.

Receipt generation or email delivery failures must not cause duplicate financial processing.

## 3. FinTrans Connect — Multi-Source Account Funding

FinTrans Connect must allow customers to fund eligible remittance and transfer transactions through multiple payment methods.

### Mandatory funding methods

1. FinTrans Banking accounts.
2. External domestic bank accounts.
3. Apple Pay.
4. Google Pay.

Preserve any additional previously approved funding methods.

### Funding from FinTrans Banking

Customers must be able to:

- Select an eligible FinTrans Banking account.
- View the available balance.
- Select the funding currency.
- Enter the amount.
- Review applicable fees and exchange rates.
- Confirm the funding operation securely.
- Receive confirmation and a transaction receipt.
- View the funding transaction in their history.

Internal funding must use the authoritative FinTrans financial ledger and atomic transaction processing.

Do not create money through duplicate wallet credits or independent balance updates.

### Funding from domestic banks

Support eligible external domestic bank funding through appropriate regulated payment integrations.

The architecture should accommodate:

- Domestic bank transfers.
- Open Banking payment initiation where supported.
- Country-specific bank payment rails.
- Unique funding references.
- Payment confirmation.
- Funding status tracking.
- Settlement reconciliation.
- Failed funding handling.
- Refunds where applicable.

Availability must depend on customer eligibility, country, currency and supported payment infrastructure.

Do not assume that every domestic bank or country supports the same funding methods.

### Apple Pay and Google Pay

Provide Apple Pay and Google Pay funding options where supported by the customer's device, country, currency, payment provider and applicable financial regulations.

Implement:

- Secure payment initiation.
- Tokenised payment handling.
- Payment confirmation.
- Duplicate payment prevention.
- Funding status tracking.
- Payment reconciliation.
- Refund handling.
- Receipt generation.

Do not directly collect or store raw card credentials.

Live Apple Pay and Google Pay functionality requires approved payment processing infrastructure and confirmation that the provider permits the intended remittance or account-funding use case.

During dissertation development, implement clearly identified simulated payment adapters with equivalent interfaces for future authorised integrations.

### FinTrans Connect funding workflow

1. Customer selects Add Money.
2. Customer enters the funding amount.
3. Customer selects the funding currency.
4. Customer selects a funding method.
5. System checks customer and regulatory eligibility.
6. System validates transaction limits.
7. System displays fees and the total amount payable.
8. Customer reviews and confirms the operation.
9. System performs required authentication.
10. Payment is initiated.
11. System verifies authoritative payment confirmation.
12. Financial ledger records are created or updated atomically.
13. Available funds are credited only when the required settlement conditions are satisfied.
14. Transaction status is updated.
15. Receipt and notification are generated.
16. Funding and settlement records are reconciled.

### Funding security requirements

Enforce:

- Customer ownership verification.
- Regulatory eligibility.
- KYC/AML checks.
- Transaction limits.
- Fraud prevention.
- Secure authentication.
- Idempotency.
- Replay protection.
- Verified payment callbacks.
- Duplicate funding prevention.
- Settlement verification.
- Double-entry accounting.
- Atomic financial processing.
- Currency precision.
- Audit logging.
- Financial reconciliation.

Never trust client-side payment success messages as authoritative evidence of received funds.

## 4. Frontend integration

Preserve the approved FinTrans desktop and mobile designs.

Integrate the additional functionality into the existing interface structure without unnecessary redesign.

### Help Centre interface

Include:

- Ask FinTrans AI.
- Chat with a human.
- Call support.
- Email support.
- Visit FinTrans website.
- Submit a support request.
- Track existing requests.
- Report fraud.
- Frequently asked questions.
- Complaints and disputes.

### Transaction receipt interface

Include appropriate actions:

- View receipt.
- Download PDF.
- Share receipt.
- Email receipt.
- Print receipt.
- Get help with this transaction.

### FinTrans Connect funding interface

The Add Money screen must display:

- FinTrans Banking.
- Domestic Bank.
- Apple Pay.
- Google Pay.

Display availability, applicable fees, funding status and estimated processing information accurately.

Unsupported funding methods must be clearly identified rather than presented as operational.

## 5. Architectural and research requirements

Implement the Help Centre, receipt engine and funding capabilities in both architectures where required for functional equivalence.

Use appropriate shared components and service boundaries.

Receipt generation, customer support communication and external payment notifications must not unnecessarily increase the duration of core financial database transactions.

Use reliable asynchronous processing where appropriate while preserving consistent transaction records.

External payment integrations must use controlled simulation during formal dissertation experiments to prevent third-party network variability from distorting architectural comparisons.

Preserve equivalent business behaviour, test workloads and security controls across both architectures.

## 6. Permanent documentation requirements

Incorporate these requirements into:

- MASTER_PROJECT_SPECIFICATION.md
- AGENTS.md
- PROJECT_PROGRESS.md
- SESSION_HANDOVER.md
- FINTRANS_PRODUCT_REGISTRY.md
- FINTRANS_INTERFACE_REQUIREMENTS.md
- Security documentation.
- Architecture decision records.
- API documentation.
- Automated testing specifications.

Do not create a ninth application.

Do not remove or rename any of the eight approved FinTrans applications.

These requirements are mandatory additions to the permanent FinTrans Global product scope.

Record implementation status accurately and distinguish simulated functionality from live commercial integrations.

Continue the current Day 6 engineering assignment before introducing unrelated implementation changes. Schedule these additional requirements within the accelerated roadmap without compromising the dissertation submission deadline.