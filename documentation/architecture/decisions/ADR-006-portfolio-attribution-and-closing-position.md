# ADR-006 Portfolio attribution and closing position

**Status** Approved accounting rules, with implementation and evidence limits below. **Date** 11 December 2026.

## Current attribution

| Authoritative position | Customer reporting |
|---|---|
| Owned account balances, including savings | Booked and attributable. Only balances eligible for outgoing use count as available. |
| Frozen or inactive owned balances | Booked and attributable, with the unavailable balance classified as restricted. |
| Protected capture while conditional | The validated liability posting reduces the buyer's cash and creates buyer-attributable protected funds. Report the conditional merchant amount separately and exclude it from the merchant's attributable position. |
| Release and ordinary Pay capture | The unconditional payable belongs to the merchant. Include it in the merchant's attributable position and exclude it from available cash. |
| Settlement | Remove the merchant payable and recognise the same amount in the merchant's posted balance. |
| Refund | Remove the hold or payable and recognise the posted buyer credit. Reversals follow authoritative financial postings. |
| External funding awaiting confirmation | Exclude from book and attributable totals until the deposit is posted. |

Current balances and Pay posting states are read in the same PostgreSQL statement snapshot. This prevents double counting the same funds as cash and an open lifecycle entitlement. Valuation uses exact decimals and published rates in the requested reporting currency, with no unsigned callback or browser state used for attribution.

## Monthly close and change

The baseline is the previous calendar month's close at the exclusive UTC boundary on day one of the current month. The isolated migration provides an owner-only, single-transaction sealing procedure for an independently reconciled export. The header records the boundary, recording time and SHA-256 digest of the evidence. Currency rows retain booked, restricted, protected and unconditional merchant positions. Mutation and truncation are blocked. Repeated sealing of the same user and boundary is rejected.

Historical rates must have been published strictly before the boundary and valid immediately before it. Both valuations use the same requested reporting currency and report rate provenance. Same-currency values require no exchange rate. Missing snapshots or necessary rates yield no comparison. Zero closing value yields no percentage. A comparison is a portfolio balance change, not an investment return. Own-account transfers create equal and opposite positions for the same beneficiary and cannot inflate booked totals. Attributed flow decomposition remains unavailable until older events have a reliable classifier and cut.

The automated independent close producer is outstanding. Before enabling it, confirm how to rebuild historical account and restriction inclusion at the boundary and what to do when historical FX pair eligibility cannot be proven. Establish a separate least-privilege authorised closing operator and recovery procedure. Do not backfill from current account balances.

## Pay workflow scope

The operator workspace derives buyer and merchant roles from authorised payment records and invokes the existing guarded release, refund and settlement routines. Continue to route shipment evidence and disputes through scoped Help Centre cases until their storage, independent reviewer authority, settlement suspension rules and resolution effects are approved. A decision reference alone is not proof that delivery took place. Future protected business-payment policies must define the same entitlement transitions and avoid granting unilateral powers to an operator.

[Portfolio API](../../api/dashboard-valuation.md) · [Pay accounting](ADR-005-simulated-merchant-settlement.md)
