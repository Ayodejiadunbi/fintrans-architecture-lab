# Simulated remittance quotation API

All requests require an authenticated customer. `GET /api/remittance/corridors` lists eligible routes. `POST /api/remittance/beneficiaries` accepts a name, destination country and currency, channel (`bank` or `mobile_money`) and an opaque synthetic reference such as `SIM-EXAMPLE01`. Real bank and mobile wallet details are outside this simulator. `GET /api/remittance/beneficiaries` lists owned beneficiaries. `DELETE /api/remittance/beneficiaries/:id` revokes one.

`POST /api/remittance/quotes` accepts `corridor_id`, `beneficiary_id`, decimal-string `principal` and a UUID `Idempotency-Key`. `GET /api/remittance/quotes/:id` retrieves an owned quote. The quote records rate version, fees, principal and destination credit. It expires after 60 seconds or when the underlying rate expires, whichever comes first. Quotation checks the single-payment policy ceiling. Execution consumes both daily and monthly allowances on principal plus fee.

## Settlement

- `POST /api/remittance/treasury/funding` funds a currency-specific simulated payout reserve. It requires the FX administrative login, current administrator authorisation, a decimal amount, currency and UUID `Idempotency-Key`.
- `POST /api/remittance/transfers` accepts an owned `quote_id`, owned `source_account_id` and UUID `Idempotency-Key`. It claims the quote, reserves the destination payout, posts source debit and fee, and creates the destination payable atomically. `GET /api/remittance/transfers` and `GET /api/remittance/transfers/:id` expose owned transfers.
- `POST /api/connect/simulator/remittance/:method/events` accepts a signed simulator event, with `method` set to `bank` or `mobile_money`. Use the Connect event contract with the transfer UUID in `intent_id` and the canonical signing array `[timestamp, "remittance", method, event_id, intent_id, amount, currency, outcome]`. Use separate simulator signing keys for the two channels.
- A confirmed payout debits the destination payable and credits payout treasury cash. A confirmed failure reverses the original entries, restores payout reserve and refunds the exact source principal and fee. It preserves consumed allowance. A paid transfer has receipt `FT-R-<transfer-id>`. A refunded transfer has receipt `FT-U-<transfer-id>`. The original failed transfer remains in history.
