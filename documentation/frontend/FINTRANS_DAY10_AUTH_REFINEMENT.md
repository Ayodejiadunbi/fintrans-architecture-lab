# Day 10 customer authentication and branding refinement

This package starts at `e984cfe`. The owner confirmed that this baseline ran on the Mac with PostgreSQL 17, migrations through 048 and the live customer dashboard in Chrome. The new package was verified in the isolated Cloud workspace. Day 10 customer and operator acceptance remains open.

## Implementation and files

- `frontend/src/Authentication.jsx` provides sign-in, create account, password recovery and authenticator recovery. It includes accessible validation and submission states and routes approved recovery grants through the existing endpoints. `frontend/src/fintrans-api.mjs` keeps public recovery calls anonymous and scoped sessions in memory.
- `frontend/src/CustomerOnboarding.jsx` follows verified MFA with profile submission, pending compliance status and transaction PIN setup. Existing users with country details and PIN setup continue to the dashboard after the scoped check. The interface reuses the verified 249-location endpoint.
- `monolithic/database/migrations/049_customer_onboarding.sql`, `monolithic/src/routes/auth.routes.js` and the acceptance suite add a guarded, write-once profile submission for an active simulated customer whose regulatory profile has not been populated or reviewed. Identity and AML status are read-only to the customer. No change was required to any existing migration. The isolated update from 048 through 049 was rehearsed.
- `frontend/src/Brand.jsx` centralises the currently approved asset. [The proposals](branding-proposals/index.html) are separate vector assets. The archived references remain unchanged. Native, receipts, AI, cards, administration and marketing have a proposed integration path and require target review.
- `frontend/src/main.jsx` and `frontend/src/styles.css` connect the dedicated authentication view while preserving the customer dashboard layout, names and order.

## Verification

The frontend build passed. The frontend suite passed 14 tests, with two gateway probes skipped. The focused monolith run passed all six test entries, including the financial acceptance suite, close tests and calendar regressions. It covers duplicate registration, scoped onboarding, invalid country rejection, concurrent duplicate profile submissions, immutable pending status from the customer's perspective, and database privilege denial. The browser ran with mandatory MFA and PIN enforced. It covered invalid passwords and authenticator codes, registration, both supervised recovery requests, keyboard entry, unauthenticated financial rejection, dashboard gating before PIN, and session revocation on sign-out. Automated WCAG A/AA scans at 1440 and 390 pixels reported no violations on the captured screens. All eight standalone SVGs loaded at both widths and the favicon rendered at 16 pixels. The SVG element and reference scan found no executable or external resources. Ledger reconciliation matched 2,713 customer accounts across all 24 active currencies and verified 196 FX operations.

Evidence is in `/workspace/.fintrans-evidence/frontend-refinement/`. Captures cover sign-in, registration, onboarding, PIN setup and the proposal gallery at both widths. Captures exclude passwords, MFA secrets, PINs and recovery codes.

## Security and approval boundaries

The customer submits synthetic profile information for the existing supervised compliance process. Submission cannot mark KYC or AML approved or grant financial eligibility. No real identity documents are collected. The simulator acknowledgement is separate from commercial privacy and terms approval, and does not constitute legal consent. A pre-existing customer with an incomplete profile that is already under review needs supervised correction. The existing public registration API retains its documented duplicate-email conflict response. The new UI shows the same next-step message for successful and duplicate registration. Recovery request responses remain generic. Browser acceptance covered recovery request intake. The existing backend supervised approval and redemption remain the authority, and full operator/browser recovery acceptance is still open.

Owner approval is required to adopt the proposed SVG assets and approve commercial notices. Portal design, production operator workflows and microservices parity remain open. Savings interest and automatic monthly closing remain disabled.
