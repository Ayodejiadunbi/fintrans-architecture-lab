# Public Supported Currencies API

`GET /api/public/currencies` is unauthenticated. Send no query parameters or request body. A successful response is HTTP 200 with JSON in this shape:

```json
{
  "currencies": [
    { "code": "GBP", "name": "British Pound Sterling", "decimal_places": 2 }
  ]
}
```

Every active catalogue entry is returned in ascending ISO currency code order. The example shows one entry. The current catalogue contains 24 active entries. `decimal_places` is an integer between 0 and 3. Catalogue support is separate from customer, account or corridor eligibility.

- HTTP 400 for unsupported inputs and 405 for unsupported methods. Express also handles HEAD using the GET route and middleware.
- HTTP 429 after 60 requests from the same IP in a one-minute window, with `Retry-After` in seconds. The budget is shared across app instances that use the same PostgreSQL store and throttle key. Behind a proxy, `req.ip` follows Express's existing trust settings.
- HTTP 503 with a generic message if the catalogue or shared throttle is unavailable.

## Implementation and deployment

- [App routing](../../monolithic/src/app.js) mounts this endpoint under its own path. [Public router](../../monolithic/src/routes/public-currencies.routes.js) selects exactly three columns from `public.currencies` with `WHERE is_active`. It uses a fixed query and accepts no customer input into SQL.
- [Shared throttle](../../monolithic/src/middleware/auth-throttle.js) hashes the client IP with a keyed HMAC and uses a dedicated scope. Existing scopes keep their limits and error messages.
- Apply [migration 053](../../monolithic/database/migrations/053_public_currency_throttle.sql) as the database function owner after 052 and before running the updated API. It adds the throttle scope to the existing function and preserves ownership and grants. The application role uses its existing catalogue SELECT and throttle EXECUTE privileges. The migration adds no currency rows or catalogue write permissions. Use the existing signing key or shared `SECURITY_THROTTLE_KEY` configuration.
- [OpenAPI contract](openapi.json) overrides the default bearer requirement for this operation. The frontend can consume the contract directly. Gateway parity is pending implementation and verification.

## Verification

The [HTTP integration test](../../monolithic/tests/integration/public-currencies.test.js) passed using migration 053, a loopback PostgreSQL replay fixture and the `fintrans_app` role. It verified the exact 24-row public projection, exclusion of an inactive fixture, read-only role permissions, status 400/405, a sanitised 503, rate-limit isolation and HTTP 401 for unauthenticated accounts, transactions and FX. The temporary inactive row was removed and the catalogue returned to 24 total and active rows.

The existing security-entry and registration-policy tests passed 9 of 9. On the established, seeded integration database, the expanded-currency verifier passed 72 of 72 assertions and rolled back its temporary financial records. Reconciliation matched 2,035 customer account balances and passed all six clearing assertions across 24 currencies. Backend `npm audit --audit-level=low` reported zero vulnerabilities. JavaScript syntax, OpenAPI JSON and Git whitespace checks passed.

To rerun the HTTP test, use an isolated migrated replay or integration database and the restricted runtime credentials. Have the database owner seed an inactive synthetic catalogue row (for example, `XTS` with `is_active=false`) if the fixture has none, and remove that row afterwards. Run from the repository root:

```bash
NODE_ENV=test FINTRANS_ALLOW_PRIVILEGED_FIXTURES=false FINTRANS_TEST_PUBLIC_CURRENCIES=true \
  node --test monolithic/tests/integration/public-currencies.test.js
```
