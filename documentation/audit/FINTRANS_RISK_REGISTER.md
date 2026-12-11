# Risk register

| Risk | Impact | Current mitigation |
|---|---|---|
| Settlement funds released in the wrong currency | High | Single-currency FX journals and independent reconciliation. Use separately prefunded payout reserves, currency-specific payables and signed simulator events. |
| Forged external confirmation | High | Require a signature, replay checks, event-to-intent matching, a dedicated provider role and an atomic ledger transition. |
| Shared DB role compromise | High | Narrow procedures and separate FX administrator credentials. Further identity binding remains open. |
| Trust authentication on an unmanaged local host | High | Do not alter the host without approval. Require restricted network access and verified password authentication in deployments. |
| Automated checks mistaken for commercial readiness | High | Separate simulation, verification and commercial sign-off states. |
| Schedule pressure | Medium | Record incomplete features and preserve the frontend approval gate. |
