# TaktSheet Commercial License & Dual-Licensing Policy

**Licensor:** Bohan VOF (Rien Scheerlinck)  
**Contact Email:** [djrien@me.com](mailto:djrien@me.com)  
**LinkedIn:** https://www.linkedin.com/in/rienscheerlinck  
**Official Repository:** https://github.com/djrien-ai/taktsheet

---

## 1. Dual-Licensing Overview

TaktSheet is distributed under a **Dual-License Model**:

1. **Community Edition - GNU AGPLv3 (`LICENSE`):**
   - Free to inspect, clone, deploy, and self-host for open-source and internal evaluation or compliant AGPLv3 use.
   - **Network Copyleft Rule (AGPLv3 Section 13):** If you modify TaktSheet and allow internal or external users to access it over a network, or bundle it into a commercial/hosted service, you are legally obligated to publish the complete source code of your entire modified application under GNU AGPLv3 and retain all copyright and attribution notices.
2. **Commercial License - Bohan VOF:**
   - Exempts your organization from GNU AGPLv3 source-disclosure and attribution obligations.
   - Grants commercial rights for closed-source internal customization, white-label branding, seat-licensed enterprise deployment, and access to Bohan VOF Enterprise Add-ons.

---

## 2. When Do You Need a Commercial License?

| Scenario | GNU AGPLv3 (Free) | Bohan VOF Commercial License |
| :--- | :---: | :---: |
| Self-hosting unmodified TaktSheet Community Edition with attribution | Permitted | Permitted |
| Modifying TaktSheet privately without publishing your modified source under AGPLv3 | **Not Permitted** | **Permitted** |
| Removing "Powered by TaktSheet" / AGPLv3 attribution (Full White-Label) | **Not Permitted** | **Permitted (`WHITE_LABEL`)** |
| Offering TaktSheet as a paid SaaS, managed service, or embedded commercial product | **Not Permitted** (unless full SaaS is AGPLv3) | **Permitted (OEM / SaaS Agreement)** |
| Microsoft Entra ID / SAML 2.0 SSO & Corporate RBAC Pack | - | **Included (`SSO_ENTRA`)** |
| Microsoft 365 / SharePoint Zero-DB Storage Adapter | - | **Included (`M365_ZERO_DB`)** |
| Native SAP / Odoo / Exact Online Net-Delta ERP Connectors | - | **Included (`ERP_CONNECTORS`)** |
| Commercial SLA, Security Questionnaire & Architecture Support | - | **Included (`PRIORITY_SLA`)** |

---

## 3. How Offline Cryptographic License Keys Work (Zero Spyware)

TaktSheet does **not** require an internet connection or phone-home telemetry to validate commercial licenses, making it suitable for strict enterprise networks and air-gapped environments:

1. Upon executing a Commercial License Agreement with **Bohan VOF**, you receive a cryptographically signed license key (`TAKTSHEET-V1.<payload>.<ed25519-signature>`).
2. The key encodes your organization name, license tier, licensed seat ceiling, unlocked enterprise feature flags, and validity period.
3. TaktSheet verifies the **Ed25519 digital signature** offline against Bohan VOF's embedded public key. Any alteration to seat limits, dates, or features invalidates the signature immediately.
4. Activate your key either inside **Administration -> License & Plan** or via the `TAKTSHEET_LICENSE_KEY` environment variable.

---

## 4. How to Request a Commercial License or Enterprise Pilot

Reach out directly to **Rien Scheerlinck (Bohan VOF)**:
- **Email:** [djrien@me.com](mailto:djrien@me.com)
- **LinkedIn:** https://www.linkedin.com/in/rienscheerlinck

Please include:
1. Organization name and country
2. Estimated number of active users (Consultants + Team Leads + FinOps Admins)
3. Desired scope (Commercial AGPLv3 Exemption, White-Label, Entra ID SSO, M365 Zero-DB Adapter, or ERP Net-Delta Connectors)
