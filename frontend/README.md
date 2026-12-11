# FinTrans Global frontend

From `frontend/`, run `npm ci`, `npm test`, then `npm run dev`. Vite forwards same-origin `/api` requests to `http://127.0.0.1:5001` by default. Set `FINTRANS_API_ORIGIN` to a trusted development API or gateway origin to run against a different architecture. In a deployment, serve the built app and route `/api` through the same origin. Run `npm run build` to compile the React and Tailwind assets.

The dashboard preserves the approved navigation, app order and desktop/mobile visual structure. The mark, map, assistant and phone images are crops from the [verified desktop design archive](../documentation/frontend/approved-designs/README.md). The original archive retains the original artwork and illustrations.

Current frontend coverage includes sign-in, MFA enrolment, session revocation, account opening and reads, Banking cash operations and history, notifications, Security Centre freeze, a Help Centre case form, and the curated simulated assistant. Connect, Pay, Cards, FX and Insights have verified data views. Express retains its approved destination and awaits the organisation workflow. Converted portfolio totals and historical change require the [server valuation contract](../documentation/api/dashboard-valuation.md). Remaining product workflows stay in the [feature matrix](../documentation/audit/FINTRANS_FEATURE_COMPLETENESS_MATRIX.md).

The same-origin client holds access tokens in memory. It drops old session responses and sends an idempotency key for a Banking payment. If the outcome is uncertain, use the same form to retry, or confirm the result from the server history before starting a new operation.
