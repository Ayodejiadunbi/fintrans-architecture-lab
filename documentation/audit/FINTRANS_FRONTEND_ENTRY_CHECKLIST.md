# Frontend entry checklist

- Receive the owner's approved desktop and mobile images and approve the exact reference versions against the interface specification. Confirm purple, lilac and white branding, approved navigation and all eight application dashboards.
- Agree the initial screen-to-route map and API response contract. Record screens that depend on outstanding product workflows in the completeness matrix with their original requirements intact.
- Demonstrate that login, initial and replacement MFA enrolment, reviewed recovery, PIN verification, expiry and revocation have safe and accessible client states. Recovery notification claims must match the in-app simulator.
- Verify ownership and administrator boundaries for the APIs displayed by the first workflow. A disabled control or hidden menu is never the financial authority. Handle 401, 403, 404 and 429 responses without exposing object existence or credential details.
- Prove replay-safe submission and server-authoritative transaction status, fees, display precision and receipts. Use the same idempotency key on retry for the same submitted request. Never compute authoritative balances in the browser.
- Reconcile protected holds, payout outcomes and card debits for any screens exposing those features. These workflows can enter together when their contractual state and entitlement tests pass.
- In the target test deployment, apply verified TLS and SCRAM for PostgreSQL, provision a shared throttle key and log collector, and verify proxy addressing and alert delivery. Document which simulator channels are available.
- Obtain owner approval before building interfaces. Experimental scope and commercial scope remain governed independently.

[Interface requirements](../frontend/FINTRANS_INTERFACE_REQUIREMENTS.md) · [Feature matrix](FINTRANS_FEATURE_COMPLETENESS_MATRIX.md) · [Route review](FINTRANS_ROUTE_AUTHORISATION_REVIEW.md)
