# Day 10 registration contact refinement

## Root cause and changes

The earlier wizard stored the dialling code and raw mobile independently, then the API concatenated +44 and 7700900123 into +447700900123. The request reached the correct handler. The installed libphonenumber max metadata treats the number as possible in length and invalid because it is in the UK range reserved for drama. The wizard routed the server's mobile error to Contact details with generic copy. Separately, concatenation could duplicate a country prefix when a complete number was pasted and did not reliably handle national trunk prefixes. Validation remains strict. The reported reserved value remains rejected.

The contact control searches the existing country data by name, ISO code or dialling code and keeps telephone country independent of residence and nationality. Countries sharing a calling code remain distinct. Parsing uses the selected numbering plan for national input and validates full +/00 international input against that plan. Valid values are stored as E.164. The optional second contact is labelled Mobile, Home, Work or Other. It is stored only in the existing encrypted profile envelope, causes no challenge, and has no authentication or recovery privileges. The primary must still be a valid mobile.

The address form displays postcode first and offers deterministic fictional UK lookups. By design it has no external network client, always permits manual correction and does not represent proof of address. Unsupported, missing and unavailable lookup cases retain manual entry. Step requests validate progressively and draft creation independently revalidates the complete form. Field-specific errors identify why a later submission returns to an earlier step. Unsaved identity fields stay in memory. The existing opaque verification handle can resume in the same tab.

## Implementation map

- `frontend/src/PersonalRegistration.jsx`, `RegistrationPhone.jsx`, `fintrans-api.mjs` and `styles.css` provide the interaction, accessible fields and focus recovery.
- `monolithic/src/services/personal-registration.js`, `registration-address.js` and `routes/registration.routes.js` provide authoritative validation, telephone reference metadata and the local lookup adapter.
- The financial integration suites now use `monolithic/tests/fixtures/privileged-user.fixture.js` to create synthetic users under explicit test-only authorisation, on named isolated databases with owner-role confirmation. The HTTP route always requires verified contacts. The normal runtime keeps the users INSERT revocation introduced by migration 050.
- No database migration, approved design, currency or ledger changes were required. The full base through 052 was replayed.

## Branding and local acceptance

`frontend/src/Brand.jsx` still renders the approved raster mark. Commit `ee4815a` explicitly separated the proposed SVG identity from the live brand. No replacement selection has been recorded. The owner can choose from the primary transparent wordmark, light and dark presentations, monochrome variants, standalone F, favicon and application icon in the [proposal gallery](branding-proposals/index.html).

In the isolated Mailpit demo, select United Kingdom +44. First enter 7700900123 to reproduce the reserved-number error. For a valid simulator-only test use the library example 07400 123456 or paste +44 7400 123456. No real SMS is sent. Select a fictional address using SW1A 1AA, edit it, and complete both contact challenges, MFA and PIN. Verify pending account-opening denial. Do not use real customer details. [Mac runbook](FINTRANS_PROFESSIONAL_REGISTRATION_MAC.md)

Bcrypt hash and comparison were exercised directly with the installed package. The npm allowlist warning from the prior install means its script did not have global approval. The tested runtime could load and use its native implementation. No global install-script policy was changed.

## Verification record

- Browser verified searchable country selection, an inline focused error for the reported UK reserved value, a valid pasted international number, a separate unverified contact, fictional lookup and manual edit, backward navigation, draft resume, both Mailpit challenges, MFA, weak PIN rejection, PIN setup, regulatory account-opening denial and revocation. Targeted automated accessibility and no-horizontal-overflow checks passed at 320, 375, 390, 768, 1024 and 1440 pixels. Sixteen screenshots were captured at 390 and 1440 pixels.
- Registration policy and bcrypt tests passed 8 of 8. The isolated verified-registration integration test passed its single scenario. The frontend passed 14 tests with two gateway skips and a production build. JavaScript syntax and both npm audits passed, with zero reported dependency vulnerabilities.
- The final combined backend acceptance, Day 7–8 and financial transaction run passed 105 tests with eight fixture-specific skips. The separate rollback harness passed six tests with zero skips and removed all temporary failure triggers. The first combined run found a Day 7 test that created a fixture after disabling the authorisation flag. Creating the fixture before that negative-test phase preserved the guard and resolved the failure.
- Reconciliation matched 2,035 integration and 1,148 rollback accounts across all 24 currencies. The integration database contained 2,850 completed Banking transactions, 182 Pay operations and 97 remittance transfers. Merchant, remittance, Connect and 209 FX operations reconciled. A privilege query confirmed the application role still lacks users INSERT after 052.
- The first browser check exposed intrinsic-width overflow at 320 pixels. The contact grid and form controls were constrained, then the complete flow passed at all six widths.

The evidence directory is `/workspace/.fintrans-evidence/registration-refinement/`. Day 10 remains pending owner Mac review. The UK lookup remains fictional and has no proof-of-address role. A selected SVG brand and production contact/address providers remain subject to approval.
