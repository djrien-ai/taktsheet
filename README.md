# TaktSheet

**Open-Source PO & Contractor Time Governance Platform (Self-Hosted Enterprise FinOps Ledger)**

[![License: AGPLv3 + Commercial](https://img.shields.io/badge/License-AGPLv3_%2F_Commercial-025DA4.svg)](./LICENSE)
[![Live Demo](https://img.shields.io/badge/Live_Interactive_Demo-GitHub_Pages-15803D.svg)](https://djrien-ai.github.io/taktsheet/)
[![TypeScript](https://img.shields.io/badge/100%25_TypeScript-Node_24_%2B_React_19-3178C6.svg)](./packages/core)
[![Docker](https://img.shields.io/badge/Self--Host-Docker_Compose-2496ED.svg)](./docs/DEPLOYMENT.md)

> **Try the full redesigned v0.2.0 app right now in your browser (zero install, all roles, localStorage-backed):**  
> **[Launch TaktSheet Live Interactive Demo](https://djrien-ai.github.io/taktsheet/)**

![TaktSheet v0.2.0 Animated Walkthrough](./docs/assets/taktsheet-demo.gif)

---

## Why TaktSheet Exists

Organizations invest millions in ERP platforms, yet still govern external contractors and Purchase Order (PO) budgets through fragile Excel sheets or clunky legacy portals. Meanwhile, modern SaaS timers (Clockify, Toggl, Harvest) and open-source trackers (Solidtime, Traggo) were built as **freelancer stopwatches**, not **monthly FinOps governance ledgers**.

**TaktSheet** combines modern 2026 workspace craft (collapsible sidebar, `Ctrl+K` command palette, Excel-grade keyboard navigation, drag-to-fill, Undo/Redo, custom logo & live color themes) with four enterprise FinOps capabilities missing from stopwatch apps:

1. **Live Weighted PO Guardrails:** Track standard (`1.0x`), Saturday (`1.5x`), Sunday/Public Holiday (`2.0x`), Night (`1.5x`), On-Call (`0.0x`), or custom tariff multipliers with real-time PO burn rings and hard cap enforcement (`R6`).
2. **Dual-Snapshot Audit Lifecycle:** Releasing a month freezes an immutable `SUBMITTED_SNAPSHOT` and opens a `WORKING_APPROVED` copy. Team Leads can correct coding errors without destroying what the consultant originally submitted, complete with a slide-over **Audit Diff** and `HTTP 409` optimistic concurrency protection.
3. **Complete Master Data, White-Label Branding & Bulk Excel PO Paste:** Manage Users, Teams, Booking Objects, and Tariff Codes right in the UI, upload your company logo and color theme, generate 12-month working-day cutoffs (`BE`, `NL`, `FR`, `DE`, `US`), and paste hundreds of PO budgets straight from Excel with EU decimal support and dry-run diff.
4. **Accounting Net-Delta Export (Zero Double-Billing):** Every accounting export commits an immutable batch. Unlocking and re-approving an already-exported month automatically generates exact net-delta posting lines (`REGULAR`, `ADJUSTMENT`, `REVERSAL`).

---

## Quick Start (Self-Hosted Production or Demo)

### Option 1: Docker Compose (Recommended)
```bash
git clone https://github.com/djrien-ai/taktsheet.git
cd taktsheet
cp .env.example .env   # Set TAKTSHEET_MODE=production & TAKTSHEET_AUTH_SECRET
docker compose up -d --build
```
Open **http://localhost:3000**. In `production` mode, the **First-Run Setup Wizard** initializes your clean SQLite WAL database and creates your first FinOps Administrator account with `scrypt`-hashed credentials and signed `HttpOnly` session cookies.

### Option 2: Local Development (Node 24+, Pure TypeScript, Zero Python)
```bash
npm install
npm test
npm run dev
```

---

## Documentation & Manuals

- **[Server Deployment Guide](./docs/DEPLOYMENT.md)** - Docker, Linux VPS, Caddy/Nginx HTTPS, SQLite WAL backups, upgrades.
- **[Configuration Reference](./docs/CONFIGURATION.md)** - `.env` variables, validation rules `R1..R9`, holiday calendars.
- **[Administrator Manual](./docs/ADMIN_MANUAL.md)** - First-Run Setup, Master Data CRUD, Branding/Logo/Themes, Bulk PO Paste, Net-Delta Exports, License Activation.
- **[User Manual](./docs/USER_MANUAL.md)** - Keyboard navigation, drag-to-fill, `Ctrl+K`, Undo/Redo, Dual-Snapshot Audit Diff.
- **[FAQ](./docs/FAQ.md)** - Architecture, SQLite scalability, privacy/GDPR, AGPLv3 vs. Commercial Licensing.

---

## Dual Licensing (GNU AGPLv3 + Bohan VOF Commercial License)

TaktSheet is dual-licensed by **Bohan VOF (Rien Scheerlinck)**:

| Capability | Community Edition (`GNU AGPLv3`) | Commercial License (`Bohan VOF`) |
| :--- | :---: | :---: |
| Full Keyboard-First Grid, Drag-to-Fill, Undo/Redo, `Ctrl+K` | Included | Included |
| Weighted PO Caps, Dual-Snapshot Audit Diff & Net-Delta CSV Export | Included | Included |
| Master Data CRUD, Custom Logo, Themes & Production Login | Included | Included |
| Self-Hosting & Source Inspection under GNU AGPLv3 | Included | Included |
| **AGPLv3 Copyleft Exemption (Closed-Source Mods / SaaS / Resale)** | - | **Commercial Key** |
| **Full White-Label Attribution Removal (`WHITE_LABEL`)** | - | **Commercial Key** |
| **Microsoft Entra ID / SAML 2.0 SSO (`SSO_ENTRA`)** | - | **Commercial Pack** |
| **Microsoft 365 / SharePoint Zero-DB Adapter (`M365_ZERO_DB`)** | - | **Commercial Pack** |
| **Native SAP / Odoo / Exact Net-Delta Connectors (`ERP_CONNECTORS`)** | - | **Commercial Pack** |

Commercial licenses use **offline Ed25519 cryptographic license keys** (zero phone-home telemetry, air-gap ready).
- Read full commercial terms in **[COMMERCIAL_LICENSE.md](./COMMERCIAL_LICENSE.md)** and legal terms in **[DISCLAIMER.md](./DISCLAIMER.md)**.
- **Request a Commercial License or Enterprise Pilot:** [djrien@me.com](mailto:djrien@me.com) | [LinkedIn (Rien Scheerlinck)](https://www.linkedin.com/in/rienscheerlinck)

---

## Clean-Room & Legal Notice

TaktSheet is an independent, 100% clean-room open-source project authored by **Rien Scheerlinck (Bohan VOF)**. Provided "AS IS" under **GNU AGPLv3** without warranty; see [LICENSE](./LICENSE) and [DISCLAIMER.md](./DISCLAIMER.md).
