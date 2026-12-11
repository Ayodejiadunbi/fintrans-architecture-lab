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

A quote is an indicative simulation with no funding, eligibility approval or allowance consumption. The internal claim routine is reserved for an atomic conversion transaction, where settlement must recheck eligibility, allowance and liquidity.
