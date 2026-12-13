# Day 10 public site and customer dashboard acceptance

## Implementation

- [PublicHome.jsx](../../frontend/src/PublicHome.jsx) provides the sticky public navigation, searchable section links, eight application introductions, Help Centre, supported currencies, AI, mobile promotion, FAQs and footer. Product descriptions distinguish simulated and planned capabilities. The footer links to implemented sections and does not claim formal authorisation or app-store availability.
- [main.jsx](../../frontend/src/main.jsx) mounts the dashboard and its data effects only after the existing sign-in and applicable onboarding screens complete. Unmounting aborts dashboard requests and clears React state. The API client's session revision invalidates authenticated responses that complete after logout. Financial operations retain their existing API controls.
- [Authentication.jsx](../../frontend/src/Authentication.jsx) accepts a direct registration entry mode. Contact and address behaviour uses the previously verified country search, optional additional telephone, simulated postcode selection and manual editing. The same Mailpit, MFA, PIN and eligibility gates remain in place.
- [fintrans-api.mjs](../../frontend/src/fintrans-api.mjs) requests public currencies without a bearer token. Use migration 053 after 052 as documented in the [currency API contract](../api/supported-currencies.md). No additional migration is introduced.
- [styles.css](../../frontend/src/styles.css) adds responsive public sections, compacts the dashboard cards and relocates the five mobile destinations to the sticky top header. The desktop sidebar, mobile security/help shortcuts and authenticated AI route remain accessible.
- Both Mac originals are retained. The transparent globe is served as a 472,240-byte WebP, down from 2,071,097 bytes, with the original dimensions and transparency. The connected-people original supports the About section. The logo, robot and Coming Soon phone artwork are reused.

Mac commit `f89fae8` was imported as `df97d85` above the Cloud currency checkpoint with matching stable patch ID and preserved author and author date. The new parent and committer metadata give it a separate commit hash. The Cloud provider reported a current running observation without a failure record. No explanation for the UI attention badge was accessible.

## Browser evidence

Chromium exercised unauthenticated entry at a private URL fragment, confirmed only the public catalogue request, and loaded 24 codes. It verified search and valid footer anchors, sticky navigation, direct registration, the initial sign-in keyboard path, the reserved UK number rejection and corrected input, optional additional contact, fictional postcode with manual editing, same-tab resumption, both Mailpit challenges, MFA enrolment and the PIN gate. The pending synthetic user was denied account creation. The authenticated dashboard opened all eight application destinations, kept Payments fourth on mobile, and returned to the public site on sign-out. The prior bearer was rejected by the server.

Public, dashboard and eight authentication/registration views passed horizontal-overflow assertions and axe WCAG A/AA scans at 320, 375, 390, 768, 1024 and 1440 px. Twenty screenshots were captured at 390 and 1440 px, with four principal screenshots included in the handoff. The 320 px public menu/search check found a missing favicon, then passed with no console errors after adding the existing mark as the favicon. Expected negative-path HTTP responses remain part of the registration journey.

The dashboard screenshots use a pending synthetic customer and therefore contain no seeded financial data or invented balances. The existing Coming Soon phone illustration was retained. The browser destination checks establish navigation, not end-to-end execution of each financial operation. Gateway parity, commercial approvals, live mobile availability and the separate Administration Portal remain open.

## Mac review

Import into a sibling worktree using the package instructions. Use the [professional registration Mac setup](FINTRANS_PROFESSIONAL_REGISTRATION_MAC.md) and apply [053](../../monolithic/database/migrations/053_public_currency_throttle.sql) to the authorised demo database if it is still at 052. Follow the [existing backup runbook](FINTRANS_MAC_CUSTOMER_RUNBOOK.md) before migrating. Review the public homepage without credentials, confirm the catalogue loads, then sign in with a synthetic customer and compare both desktop and mobile navigation against the supplied screenshots.

## Automated and database results

- Frontend tests passed 15 of 17. The two gateway checks were skipped because the gateway and synthetic MFA session are unavailable. Production build and both dependency audits passed. The audits reported zero vulnerabilities.
- The broad financial run produced 104 passes, eight isolated-fixture skips and three failures. The initial command omitted FX administration and provider simulation settings, and the regular integration fixture had too much USD liquidity for the contention test. The three targeted reruns all passed after loading the existing isolated settings and running the FX settlement test against the small-reserve rollback database. No financial controls or tests were altered.
- The separate rollback run passed all six failure-injection cases and confirmed zero remaining temporary failure triggers. The two inactive-currency financial cases were skipped in the broad run. The separate public currency API test verified inactive-row exclusion, quota, read-only catalogue permissions and protected-route denial. Its synthetic catalogue row was removed.
- Reconciliation matched 2,273 integration and 1,164 rollback customer accounts, and each database passed six clearing assertions across 24 currencies. No host PostgreSQL settings or application source on the backend were changed by this frontend package.

Raw evidence is retained in `/workspace/.fintrans-evidence/frontend-restructuring/`.
