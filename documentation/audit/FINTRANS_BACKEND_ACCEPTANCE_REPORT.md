# Backend acceptance report

## Pre-push review

The six commits from `fb9190a` through `672efc5` match their recorded purposes: limits, FX quotations, FX settlement, Days 7–8 database changes, Days 7–8 API changes, and documentation. The worktree was clean at inspection and live `origin/develop` pointed at `fb9190a`. The range adds migrations 020–028 and leaves previously tracked migrations unchanged. The two archived verification manifests passed SHA-256 checking. Credential-pattern checks cover common secret formats. Synthetic test records, generated passwords and runtime signing credentials stay in the test environment.

The audit used the master specification, engineering instructions, product registry, interface requirements, supplementary requirements, feature matrix, gap register and the published project progress milestones. A separate detailed roadmap artefact was unavailable in the workspace. The [feature matrix](FINTRANS_FEATURE_COMPLETENESS_MATRIX.md) maps implementation and gaps against the approved scope.

## Backend checkpoint

This is a verified simulated monolith slice. Migrations 029–031 add owned support cases and agent actions, session controls, monthly Banking outflows and budgets, a simulated card lifecycle, merchant checkout, and controlled settlement with merchant payables and protected holds. Existing financial engines remain in service. The confirmed Pay posting model is documented in [ADR-005](../architecture/decisions/ADR-005-simulated-merchant-settlement.md).

The default test count after Days 7–8 was **115 entries, 112 passes, zero failures and three skips**. The legacy Banking and FX cases remained the same. The new Days 7–8 integrated scenario was gated for its own disposable database and passed separately. The two inactive-currency cases passed in a separate stateful phase. PostgreSQL reconciliation and permission checks run through `psql` independently of the Node counter.

## Remaining implementation estimate

These are planning ranges in focused engineering days for one engineer. They assume simulator-only rails and exclude frontend, distributed parity verification, commercial approvals and external security testing lead time.

| Order | Remaining package | Effort |
|---|---|---|
| 1 | Complete factor recovery, emergency account freeze and recovery, security event monitoring and adverse-path tests | 3–5 days |
| 2 | Complete merchant onboarding, developer authentication, recurring charges, durable billing and wallet lifecycle, scoped refunds, disputes, chargebacks and protected shipment/milestone evidence | 7–12 days |
| 3 | Add Express professional onboarding, permissions and payment workflows, Connect bill integration, and Banking savings lifecycle and controls | 5–9 days |
| 4 | Expand Insights to all posting families, complete trusted knowledge and support escalation, secure attachments, and add approved receipt delivery channels | 4–7 days |
| 5 | Complete end-to-end negative, concurrency, migration and contract verification and independent security review | 4–7 days |

The remaining range is **23–40 focused engineering days** before frontend or microservices parity work. To protect the dissertation schedule, prioritise a reviewed, explicitly scoped simulation checkpoint for studies, then complete the remaining commercial capabilities in owned packages. Any reduction of the acceptance scope requires owner approval.

**Gate status:** full backend acceptance remains open. Verify the pending packages in the [gap register](FINTRANS_GAP_REGISTER.md). Days 9–11 frontend development cannot enter until the owner reviews the backend report. Publication of the Day 6–8 checkpoints awaits explicit owner approval.

## Final verification and fixture restoration

- Final default run with the FX fixtures enabled reported 116 Node entries, 112 passed, zero failed and four fixture-dependent skips. The Days 7–8 integrated scenario and the new backend acceptance scenario each passed separately. Both inactive-currency scenarios passed in the dedicated phase. On resumption, ZMW was already active and all 24 currencies were active. No temporary ledger, audit, notification or account-ledger failure trigger remained.
- Migration replay applied 021–031 in a separate disposable database that already contained 020. No earlier migration file changed. The OpenAPI catalogue contains 62 paths, including the 21 operations added in this checkpoint.
- The acceptance database reconciled 25 customer balances plus merchant captures, payables, protected holds, allowances, FX, remittance and Connect. The rollback database reconciled 1,097 customer balances, 1,172 completed original transactions and 2,082 daily/monthly usage rows. Banking clearing checks covered all 24 currencies.
- The dependency audit reported zero findings. The PostgreSQL test rules still include local and host trust entries alongside host SCRAM. The SCRAM cutover proposal remains subject to owner approval. Independent penetration testing, credential rotation, distributed controls and simulator-to-production verification remain open.
- Raw output and its SHA-256 manifest are preserved at `/workspace/.fintrans-evidence/backend-acceptance`. Day 6 and Days 7–8 evidence remains in the corresponding prior archive directories.
