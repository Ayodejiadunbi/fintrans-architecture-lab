# FX rates and quotations

All paths require a FinTrans bearer token. Pair maintenance and rate publication check the actor's current administrator status in PostgreSQL. Customer quote operations derive the actor from the authenticated token subject.

| Method and path | Request | Behaviour |
|---|---|---|
| `GET /api/fx/pairs` | None | Lists enabled directional pairs with active currencies. |
| `PUT /api/fx/pairs` | `source_currency`, `destination_currency`, `is_active` | Creates, enables or disables a directional pair. |
| `POST /api/fx/pairs/:id/rates` | `rate`, `fee`, `source_reference`, `valid_until` | Appends an immediate rate version with administrative provenance. The UTC expiry caps subsequent quote lifetimes. |
| `POST /api/fx/quotes` | `pair_id`, `principal` and UUID `Idempotency-Key` header | Creates an indicative quote or returns the original snapshot for an identical retry. Conflicting input with the same key returns 409. |
| `GET /api/fx/quotes/:id` | Quote ID | Returns an owned quote, including its expiry. A missing quote or another customer's quote returns 404. |

Send monetary values and rates as decimal strings. A quote includes the source principal, fee and total debit, the rate version, the two currencies, and the authoritative destination credit. It also preserves the unrounded credit and the signed rounding difference in destination currency. PostgreSQL uses exact NUMERIC arithmetic and defaults to half-even at the destination currency precision. Quote lifetime is 60 seconds at most and ends earlier when its rate expires. Superseding a rate leaves prior quote terms intact until expiry. Disabling a pair prevents internal claims.

A quote is an indicative simulation. Conversion checks account ownership, active currencies, current regulatory eligibility, total-debit allowance and treasury liquidity. The posting transaction claims the quote once.

## Settlement endpoints

| Method and path | Request | Result |
|---|---|---|
| `GET /api/fx/treasury` | Administrator | Available simulated reserves by currency. |
| `POST /api/fx/treasury/funding` | Administrator, currency, decimal amount and UUID `Idempotency-Key` | Explicit contribution with a stable operation ID. |
| `POST /api/fx/conversions` | Quote ID, owned source and destination account IDs, UUID `Idempotency-Key` | Settled conversion with authoritative principal, fee, debit and credit. |
| `POST /api/fx/conversions/:id/reversals` | Administrator, reason and UUID `Idempotency-Key` | Full linked compensating operation, including the original fee. |
| `GET /api/fx/operations` and `GET /api/fx/operations/:id` | Authenticated customer | Recent owned operations or a specific owned operation. |

Settled operations also appear in banking transaction history. Notifications include the optional FX operation ID. `FX-<operation UUID>` is a stable receipt reference. The committed operation references the original quote and, for reversals, the original conversion so the future universal receipt engine can render exact historical terms.

Identical retries return the committed operation. Conflicting reuse, insufficient liquidity, insufficient customer funds, exhausted allowance and reversal exceptions return 409. Expired or unavailable quotes return 404. Regulatory or administrative denial returns 403. The API records unrecoverable reversals for controlled resolution.
