# Emergency account freeze contract

The owner approved this policy with safeguards on 11 December 2026. Migration 037 implements the authoritative outgoing restriction in the monolith. Microservices must reuse this ledger boundary or demonstrate identical atomic behaviour.

## Approved behaviour

- An authenticated account owner can freeze their own account using a current MFA-verified session. Repeating the request returns the same effective state. Require supervised identity review and separate authority for lifting a fraud-related freeze. Keep PIN and credential recovery independent.
- Store a debit restriction separately from account active status. A frozen account remains visible to its owner and can receive approved incoming credits and refunds. Deactivation and closure retain their existing meaning.
- Reject new debits across Banking, FX, Connect, Remittance and Pay, including funded card payments. Check the restriction under the authoritative account row lock in every settlement path. The lock determines whether a concurrent debit precedes the freeze or is rejected after it takes effect.
- Allow a refund owed to the frozen account and incoming eligible credits subject to existing eligibility and limits. Existing external commitments, prior holds and a reversal that would debit a frozen account need an explicit authorised resolution policy. Preserve the original entries and expose pending or restricted states when a compensation cannot safely complete.
- Record the actor, account, state transition and approved reason category. Notify the owner and keep private case details out of customer-visible transaction descriptions. The application role must have no direct write access to the restriction state.

## Reviewed paths and acceptance

Migrations 020, 022, 027 and 031 show separate Banking, FX, Remittance/Connect and Pay posting paths. Several use account active status for both sending and receiving. Reusing that flag would alter credit and refund semantics. Card-backed capture shares Pay settlement. Account freeze and all debit paths must share the same lock and create no balance, posting or allowance change when the debit is denied.

Verify concurrent freeze/debit ordering for every product, owner and cross-owner behaviour, repeat freeze and release attempts, credit and refund treatment, terminal hold and reversal outcomes, preserved balance viewing, audit permissions and full financial reconciliation. Exercise the same contract in both architectures.

## Authorised operations

The customer submits a fresh authenticator code and `frozen` boolean to `PUT /api/security/accounts/:id/freeze`. The response reports the customer restriction and whether any outgoing restriction remains. Existing card freeze continues to act on an individual card.

Use an individually provisioned `fintrans_restriction_operator` login for administrative, fraud and regulatory actions. The operator can remove an administrative restriction or open a fraud/regulatory review with a unique case reference. A different `fintrans_restriction_reviewer` login validates the case and explicitly completes the release. Use restricted operational credentials and retain the case evidence separately. The normal application role cannot run these routines or write the restriction state. Provisioning and validation of these logins in the target environment remain open.

Freeze leaves holds and pending operations unchanged. Resolve a prior commitment through its existing business controls: signed provider confirmation or refund for remittance, existing scoped release/refund and settlement actions for protected Pay, and authorised reversal through the ledger. If a resolution would debit a restricted account, keep the commitment outstanding and escalate to the restriction authority. Retry the original idempotency key only after the appropriate restriction has been reviewed and lifted. The implementation provides no debit bypass. An integrated operator case dashboard and workflow across products remain outstanding.

[Migration 037](../../monolithic/database/migrations/037_enforce_account_freeze.sql) · [Remaining backend packages](FINTRANS_BACKEND_PACKAGE_SEQUENCE.md)

## Verified monolith evidence

On 11 December 2026, the focused backend tests passed the account-lock freeze/debit race, frozen Banking, FX, Remittance, Connect and Pay/card debits, FX reversal rejection, eligible credits, signed remittance refund, pending funding preservation, protected posting preservation, fresh TOTP and replay denial, and restricted operator/reviewer actions. SQL verified cached restriction counts and private privileges. The wider suite recorded 109 passes and eight fixture skips. Six rollback cases passed separately. The two inactive-ZMW scenarios rely on earlier evidence. Reconciliation matched 2,359 accounts across the two disposable databases and the separate merchant, remittance and FX checks passed. Raw evidence and checksums are in `/workspace/.fintrans-evidence/account-freeze/`.
