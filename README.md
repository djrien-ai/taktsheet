# TaktSheet

**Open-Source PO & Contractor Time Governance Platform (Self-Hosted Enterprise FinOps Ledger)**

[![License: AGPLv3 + Commercial](https://img.shields.io/badge/License-AGPLv3_%2F_Commercial-025DA4.svg)](./LICENSE)
[![Live Demo](https://img.shields.io/badge/Live_Interactive_Demo-GitHub_Pages-15803D.svg)](https://djrien-ai.github.io/taktsheet/)
[![TypeScript](https://img.shields.io/badge/100%25_TypeScript-Node_24_%2B_React_19-3178C6.svg)](./packages/core)
[![Docker](https://img.shields.io/badge/Self--Host-Docker_Compose-2496ED.svg)](./docs/DEPLOYMENT.md)

> **Try TaktSheet v0.3.0 right now in your browser (zero install, all 3 roles, `localStorage`-backed):**  
> **[Launch TaktSheet Live Interactive Demo](https://djrien-ai.github.io/taktsheet/)**

![TaktSheet Product Walkthrough](./docs/assets/taktsheet-demo.gif)

---

## Why TaktSheet Exists

Organizations invest millions in ERP platforms, yet still govern external contractors and Purchase Order (PO) budgets through fragile Excel sheets or clunky legacy portals. Meanwhile, modern SaaS timers (Clockify, Toggl, Harvest) and open-source trackers (Solidtime, Traggo) were built as **freelancer stopwatches**, not **monthly FinOps governance ledgers**.

**TaktSheet** combines modern 2026 workspace craft (collapsible sidebar, `Ctrl+K` command palette, Excel-grade keyboard navigation, `hh:mm` / `7u52` / EU-decimal input with inline validation, drag-to-fill, Undo/Redo, custom logo & live color themes) with five enterprise FinOps capabilities missing from stopwatch apps:

1. **Live Weighted PO Guardrails & Two-Tier Daily Caps:** Track standard (`1.0x`), Saturday (`1.5x`), Sunday/Public Holiday (`2.0x`), Night (`1.5x`), On-Call (`0.0x`), or custom tariff multipliers with real-time PO burn rings, hard cap enforcement (`R6`), and two-tier daily caps (`R3`: hard physical 24h/day ceiling + configurable soft/hard daily limit).
2. **Dual-Snapshot Audit Lifecycle & Prior-Month Corrections:** Releasing a month freezes an immutable `SUBMITTED_SNAPSHOT` and opens a `WORKING_APPROVED` copy. Team Leads can correct coding errors without destroying what the consultant originally submitted, complete with a slide-over **Audit Diff**, `HTTP 409` optimistic concurrency protection, and **Prior-Month Correction rows** to book forgotten hours from closed periods without reopening closed books.
3. **External-Safe vs. Internal A4 Landscape PDF Printing:** Consultants, Approvers, and Admins can print either an **External-Safe PDF (Daily Totals Only)** that redacts internal project codes, cost centers, PO numbers, and tariffs for safe agency/client sharing, or an **Internal Detailed PDF (Full 31-Day Matrix)** with tariff breakdown and audit stamps.
4. **Complete Master Data, White-Label Branding & Bulk CSV / Excel Operations:** Manage Users, Teams, Booking Objects (with multi-token search), and Tariff Codes right in the UI, upload your company logo and color theme, generate 12-month working-day cutoffs (`BE`, `NL`, `FR`, `DE`, `US`), bulk-paste PO budgets from Excel, and bulk-upload consultant timesheets from Daily or Monthly Matrix (`D01..D31`) CSV/Excel templates with atomic dry-run validation.
5. **Accounting Net-Delta Export (Zero Double-Billing):** Every accounting export commits an immutable batch (including `CorrectionPeriod` attribution). Unlocking and re-approving an already-exported month automatically generates exact net-delta posting lines (`REGULAR`, `ADJUSTMENT`, `REVERSAL`).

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

- **[User Manual](./docs/USER_MANUAL.md)** - Complete guide for Consultants & Team Leads: `hh:mm` / `7u52` / EU-decimal input, keyboard shortcuts, Prior-Month Corrections, External-Safe vs. Internal A4 PDF Printing, and Dual-Snapshot Audit Diff.
- **[Administrator Manual](./docs/ADMIN_MANUAL.md)** - First-Run Setup, Master Data CRUD, Branding/Logo/Themes, Bulk PO Paste, Bulk Timesheet CSV/Excel Upload, Operations & Audited Overrides, Net-Delta Exports, and License Activation.
- **[Server Deployment Guide](./docs/DEPLOYMENT.md)** - Docker Compose, Linux VPS, Caddy/Nginx HTTPS, SQLite WAL online backups, and zero-friction upgrades.
- **[Configuration Reference](./docs/CONFIGURATION.md)** - `.env` variables, two-tier validation rules `R1..R9`, and national public holiday calendars.
- **[FAQ](./docs/FAQ.md)** - Architecture, SQLite WAL scalability, privacy/GDPR, and GNU AGPLv3 vs. Commercial Licensing.

---

## Dual Licensing (GNU AGPLv3 + Bohan VOF Commercial License)

TaktSheet is dual-licensed by **Bohan VOF (Rien Scheerlinck)**:
- **Community Edition:** Licensed under the full canonical **GNU Affero General Public License v3.0** ([LICENSE](./LICENSE)).
- **Commercial License:** Available from **Bohan VOF** ([COMMERCIAL_LICENSE.md](./COMMERCIAL_LICENSE.md)) for closed-source modifications, SaaS/resale rights, white-label attribution removal, and Enterprise packs.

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
