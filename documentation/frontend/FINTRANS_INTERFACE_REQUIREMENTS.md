# FinTrans Global — Frontend Interface Requirements

Version: 1.0

Effective date: 8 December 2026.

Project owner: Ayodeji Sunday Adunbi.

Tagline: Digital Banking for a Borderless World.

Mission: Connecting Africa to the World.

Status: Approved requirements; implementation pending.

## 1. Purpose

This specification supplements the original approved
FinTrans Global desktop and mobile interface designs.

It does not authorise replacement or removal of any
previously approved design or functionality.

## 2. Protected application structure

The following names and order must be preserved:

1. FinTrans Banking
2. FinTrans Connect
3. FinTrans Express
4. FinTrans Global Finance
5. FinTrans Pay
6. FinTrans Cards
7. FinTrans Insights
8. FinTrans AI

Security and Help Centre are platform-wide services,
not additional applications.

## 3. Branding and navigation

- Preserve purple, lilac and white branding.
- Preserve approved desktop dashboard layouts.
- Preserve approved mobile dashboard layouts.
- Preserve account cards and financial service shortcuts.
- Preserve existing FinTrans AI functionality.
- Keep the approved mobile dashboard destinations in the sticky top navigation:

  Home | Accounts | AI | Payments | More

- Do not redesign approved interfaces without
  explicit project owner approval.

## 4. Mandatory interface governance

Authority: Ayodeji Sunday Adunbi, Project Owner.

Effective date: 8 December 2026.

Status: Approved mandatory requirements; implementation pending.

### Mandatory interface requirements

- Security and Help Centre must be accessible on both
  desktop and mobile interfaces.
- Provide dedicated Security and Help Centre desktop navigation.
- Provide visible Security and Help Centre mobile home shortcuts.
- Provide dedicated Security and Help Centre sections
  within the mobile More menu.
- Emergency fraud reporting must be easily accessible.
- Maintain equivalent security and customer support
  capabilities across desktop and mobile.
- Preserve existing approved navigation and functionality.
- Preserve purple, lilac and white branding.
- Preserve all eight approved applications.

### Security capabilities

- Biometric authentication on supported devices.
- Multi-factor authentication.
- Transaction PIN management.
- Device management.
- Active session management.
- Emergency account freeze.
- Security alerts.
- Password management.
- Fraud and suspicious activity reporting.

### Help Centre capabilities

- FinTrans AI customer assistance.
- Human live chat.
- Telephone support.
- Email support.
- Support tickets and complaint tracking.
- Frequently asked questions.
- Payment dispute assistance.
- Emergency security escalation.

### Product structure protection

Security and Help Centre are platform-wide services
supporting all eight approved FinTrans applications.

They must not be classified as additional applications.

FinTrans AI must never request passwords, transaction
PINs or OTPs, or independently authorise financial
transactions.

### Engineering enforcement

- Include these requirements in frontend development.
- Include these requirements in desktop and mobile
  design acceptance testing.
- Verify navigation accessibility and functional parity.
- Enforce backend authentication and authorisation
  for sensitive security operations.
- Do not present simulated support or security
  capabilities as live production services.
- Distinguish approved requirements from implemented
  and verified functionality.
- Preserve all previously approved governance laws.

Only Ayodeji Sunday Adunbi, the project owner,
may authorise amendments to these requirements.

## 5. Frontend acceptance criteria

The following criteria operationalise the approved
interface requirements for implementation and testing.

| Test ID | Acceptance criterion |
|---------|----------------------|
| UI-001 | All eight approved applications retain their exact names and order. |
| UI-002 | Desktop navigation includes Security. |
| UI-003 | Desktop navigation includes Help Centre. |
| UI-004 | Mobile home screen includes a visible Security shortcut. |
| UI-005 | Mobile home screen includes a visible Help Centre shortcut. |
| UI-006 | Mobile More menu includes a dedicated Security section. |
| UI-007 | Mobile More menu includes a dedicated Help Centre section. |
| UI-008 | Emergency fraud reporting is easily accessible on both interfaces. |
| UI-009 | Mobile dashboard navigation stays at the top and preserves its five destinations and order. |
| UI-010 | Approved branding and existing functionality are preserved. |
| UI-011 | Security capabilities provide equivalent outcomes across devices. |
| UI-012 | Customer support capabilities provide equivalent outcomes across devices. |
| UI-013 | Sensitive operations require appropriate backend authentication and authorisation. |
| UI-014 | Unauthorised users cannot access protected account security operations. |
| UI-015 | Simulated services are not represented as live production services. |
| UI-016 | FinTrans AI never requests passwords, transaction PINs or OTPs. |
| UI-017 | FinTrans AI cannot independently authorise financial transactions. |
| UI-018 | Responsive layouts preserve access to mandatory navigation and services. |
| UI-019 | Keyboard navigation and accessible control labels are verified. |
| UI-020 | Existing financial functionality passes regression testing after interface changes. |

## 6. Implementation technology

- React.
- Vite.
- Tailwind CSS.
- REST API integration.
- Responsive desktop and mobile layouts.
- Secure backend integration.

Frontend controls must not replace server-side
authentication, authorisation or financial validation.

## 7. Development and verification schedule

Days 9–11:

- Implement approved responsive interface layouts.
- Implement Security and Help Centre navigation.
- Integrate available backend functionality.
- Identify and clearly label simulated capabilities.
- Execute frontend acceptance and regression tests.

Subsequent development:

- Verify architectural equivalence.
- Complete security integration.
- Perform accessibility and security testing.
- Record test evidence and outstanding limitations.

## 8. Design approval and change control

Original approved interface images remain authoritative
for existing layout and visual design.

The newly approved Security and Help Centre amendment
must be incorporated without removing existing features.

Updated interface images require project owner approval
before becoming the new visual design baseline.

Only the project owner may authorise amendments to
approved product structure and interface requirements.

## 9. Current implementation status

- Interface governance: approved.
- Frontend specification: documented.
- Updated interface images: pending.
- Frontend implementation: pending.
- Backend security integration: pending.
- Acceptance test execution: pending.

No acceptance criterion is considered passed until
supported by recorded implementation and test evidence.

FinTrans Global remains an academic prototype.
No real customer funds may be processed.

## 10. Supplementary interface acceptance requirements

Apply the [mandatory supplementary requirements](../governance/FINTRANS_SUPPLEMENTARY_REQUIREMENTS.md) within the approved desktop and mobile layouts.

- The Help Centre includes AI and direct human chat, call and email options, website access, support submission and tracking, fraud reporting, FAQs, complaints and disputes.
- Applicable transactions offer receipt viewing, PDF download, sharing, email, print and transaction-specific support from confirmation and history.
- FinTrans Connect Add Money lists FinTrans Banking, Domestic Bank, Apple Pay and Google Pay with eligibility, fees, status and processing estimates. Show unsupported methods as unavailable. Label simulated interactions clearly.

These acceptance requirements are pending implementation and verification.

## 11. Approved visual references

Follow the [approved visual references and archive index](approved-designs/README.md) for desktop and mobile layout, the worldwide connectivity artwork and authoritative financial data. Review the separate promotional reference for banner artwork when its original is available.

## 12. Personalised welcome

Show a subtle personalised greeting above the existing Home content after authenticated entry and on return. Reuse the shared greeting component on desktop and mobile. Preserve the approved artwork, typography, palette, mission, tagline, dashboard sections and navigation. Use accessible live text and bidirectional isolation for international names. Do not show names on unauthenticated, revoked or locked screens. The customer manages greeting language, name, zone, location and celebration consent through Welcome preferences in Security Centre. [Welcome service and calendar](../api/personalised-welcome.md)

## Day 10 public site and customer dashboard

The public homepage has its own sticky navigation, content search, eight service introductions, Help Centre access, institutional footer and public catalogue. Preserve the approved connectivity artwork, copy, current logo and palette. Display the approved mobile dashboard destinations in the sticky top header. Keep the established desktop sidebar and the mobile Home and More shortcuts to Security Centre and Help Centre.

Mount the customer dashboard only after the customer completes applicable authentication and onboarding. A private fragment on a public URL must not initiate customer API requests. Unmount the dashboard on sign-out or session expiry. Obtain public supported-currency names, codes and precision from the authoritative catalogue, and keep the public request free of customer bearer credentials. Store availability, organisation workflows and commercial activity must be described according to their actual status. [Currency contract](../api/supported-currencies.md)
