# TaktSheet Commercial License & Enterprise Pilot Policy

**Licensor:** Bohan VOF (Rien Scheerlinck)  
**Contact Email:** [djrien@me.com](mailto:djrien@me.com)  
**LinkedIn:** https://www.linkedin.com/in/rienscheerlinck  
**Product Showcase & Demo:** https://github.com/djrien-ai/taktsheet

---

## 1. Proprietary Licensing Overview

TaktSheet is **proprietary commercial software** owned by **Bohan VOF (Rien Scheerlinck)**. All rights are reserved.

1. **Interactive Browser Demo (Evaluation Only):**
   - Publicly accessible at `https://djrien-ai.github.io/taktsheet/` strictly for non-production product evaluation and demonstration.
   - Reverse engineering, redistribution, resale, or extraction of TaktSheet assets or logic for commercial use without written authorization is prohibited.
2. **Self-Hosted Commercial License (Bohan VOF):**
   - Grants your organization authorized access to TaktSheet private self-hosted Docker deployment images, production updates, and an offline-verified Ed25519 seat license key.
   - Available for internal enterprise deployment, white-label agency rollouts, and OEM/managed service agreements.

---

## 2. Commercial Editions & Enterprise Modules

| Capability | Standard Commercial | Enterprise Edition |
| :--- | :---: | :---: |
| Self-hosted production Docker deployment (SQLite WAL, ACID + `HTTP 409`) | Included | Included |
| Weighted PO caps (`R1..R9`), 3-decimal math, Dual-Snapshot Audit & Version History | Included | Included |
| 4-Step Bulk CSV/Excel Import Wizard + Traffic-Light Preview + 1-Click Undo | Included | Included |
| External-Safe vs. Internal A4 Landscape PDFs & Accounting Net-Delta Exports | Included | Included |
| Offline Ed25519 cryptographic license key (zero telemetry, air-gap ready) | Included | Included |
| Full White-Label Attribution Removal (`WHITE_LABEL`) | Optional | **Included** |
| Microsoft Entra ID / SAML 2.0 SSO & Corporate RBAC Pack (`SSO_ENTRA`) | Optional | **Included** |
| Microsoft 365 / SharePoint Zero-DB Storage Adapter (`M365_ZERO_DB`) | Optional | **Included** |
| Native SAP / Odoo / Exact Online Net-Delta ERP Connectors (`ERP_CONNECTORS`) | Optional | **Included** |
| Commercial SLA, Security Questionnaire & Architecture Support (`PRIORITY_SLA`) | Optional | **Included** |

---

## 3. How Offline Cryptographic License Keys Work (Zero Telemetry)

TaktSheet does **not** require an internet connection or phone-home telemetry to validate commercial licenses, making it suitable for strict enterprise networks and air-gapped environments:

1. Upon executing a Pilot or Commercial License Agreement with **Bohan VOF**, you receive access to the private container image and a cryptographically signed license key (`TAKTSHEET-V1.<payload>.<ed25519-signature>`).
2. The key encodes your organization name, license tier, licensed seat ceiling, unlocked enterprise feature flags, and validity period.
3. TaktSheet verifies the **Ed25519 digital signature** offline against Bohan VOF's embedded public key. Any alteration to seat limits, dates, or features invalidates the signature immediately.
4. Activate your key either inside **Administration -> License & Plan** or via the `TAKTSHEET_LICENSE_KEY` environment variable.

---

## 4. How to Request a Pilot or Commercial License

Reach out directly to **Rien Scheerlinck (Bohan VOF)**:
- **Email:** [djrien@me.com](mailto:djrien@me.com)
- **LinkedIn:** https://www.linkedin.com/in/rienscheerlinck

Please include:
1. Organization name and country
2. Estimated number of active users (Consultants + Team Leads + FinOps Admins)
3. Desired scope (Self-Hosted Pilot, Standard Commercial, White-Label, Entra ID SSO, M365 Zero-DB Adapter, or ERP Net-Delta Connectors)
