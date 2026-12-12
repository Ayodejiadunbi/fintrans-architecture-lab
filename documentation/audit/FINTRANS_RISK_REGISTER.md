# Risk register

| Risk | Impact | Current mitigation |
|---|---|---|
| Settlement funds released in the wrong currency | High | Single-currency FX journals and independent reconciliation. Use separately prefunded payout reserves, currency-specific payables and signed simulator events. |
| Forged external confirmation | High | Require a signature, replay checks, event-to-intent matching, a dedicated provider role and an atomic ledger transition. |
| Shared DB role compromise | High | Narrow procedures and separate FX administrator credentials. Further identity binding remains open. |
| Trust authentication on an unmanaged local host | High | Do not alter the host without approval. Require restricted network access and verified password authentication in deployments. |
| Automated checks mistaken for commercial readiness | High | Separate simulation, verification and commercial sign-off states. |
| Schedule pressure | Medium | Record incomplete features and preserve the frontend approval gate. |

Protected disbursement is limited to an authenticated purchaser decision in simulation. Logistics verification and post-settlement dispute handling remain launch risks. Scoped staff membership permits access to an assigned support case; retention and secure document storage remain unimplemented.

Professional registration follow-up risks include a finite password deny list, expiry without a deployed purge job, bearer draft replay after browser compromise, owner-approved key rotation and provider delivery, legacy customer cohort policy, and jurisdiction-specific age, tax and address requirements. Keep these controls in the isolated simulator until target acceptance. [Registration ADR](../architecture/decisions/ADR-007-verified-personal-registration.md)
