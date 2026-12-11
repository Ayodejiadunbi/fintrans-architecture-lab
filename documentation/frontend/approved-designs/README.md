# Approved FinTrans Global design references

The owner confirmed the approved visual direction on 11 December 2026. The corrected desktop and mobile references supersede the earlier designs. The promotional reference is secondary and applies to branding.

| Archive filename | Scope | Archive status |
|---|---|---|
| `fintrans-desktop-approved.png` | Primary desktop dashboard layout | Verified against `SHA256SUMS.txt` and the owner-supplied hash. |
| `fintrans-mobile-approved.png` | Primary mobile dashboard and Banking layouts | Verified against `SHA256SUMS.txt` and the owner-supplied hash. |
| `fintrans-promotional-branding.webp` | Secondary promotional branding | Verified against `SHA256SUMS.txt` and the owner-supplied hash. |

All three originals were integrated byte-for-byte from published commit `3617658` and verified on 11 December 2026. The [SHA-256 manifest](SHA256SUMS.txt) contains the verified hashes. Derived interface artwork in the frontend uses crops of the desktop original. The archived originals remain intact.

## Implementation constraints

- Preserve the approved desktop and mobile dashboard layouts, purple, lilac and white palette, typography, cards, navigation, financial shortcuts and overall appearance.
- Use the promotional branding reference to inform the mission banner artwork on both layouts. Show interconnected regions across the Americas, Europe, Africa, Asia and Oceania. Keep the approved dashboards as the layout references.
- Retain “Connecting Africa to the World” and “Digital Banking for a Borderless World.”
- Preserve access to all eight applications in order: FinTrans Banking, FinTrans Connect, FinTrans Express, FinTrans Global Finance, FinTrans Pay, FinTrans Cards, FinTrans Insights and FinTrans AI. Grouped navigation must retain distinct, accessible destinations. Preserve the Security Centre and Help Centre requirements across desktop and mobile.
- Treat all balances, transactions and spending figures shown in the references as illustrative. Retrieve authoritative financial values from verified backend routes. For totals or indicators with no verified contract, show a truthful unavailable state until that contract is available.
- Obtain owner approval before any significant visual or logo change.

[Interface requirements](../FINTRANS_INTERFACE_REQUIREMENTS.md) · [Initial screen-to-API map](../FINTRANS_INITIAL_SCREEN_API_MAP.md)

## Corrected preview review

Both primary dashboard references show worldwide connectivity, the eight approved applications and the required tagline. The archived desktop banner uses “Connecting the World Through Finance” as its headline. The implementation keeps that headline and includes “Connecting Africa to the World” as the mission line. The desktop sidebar includes Security Centre and Help Centre. The mobile preview covers Home and Banking. Implement and verify the previously approved mobile Security Centre and Help Centre entry points on Home and in More.

The owner confirmed “Payments” on 11 December 2026 for the fourth mobile bottom-navigation tab. Keep that label in the implementation. The “Transactions” text remains part of the unmodified mobile source image. The promotional reference uses a different logo treatment and shorter mission wording. Use the primary dashboard branding and the approved mission for the interface.

Preserve illustrative figures, investment descriptions, app-store badges and trademark symbols byte-for-byte in archived originals. In the interface, use verified backend data and verified capability descriptions. Public-facing store and trademark claims require separate owner confirmation.
