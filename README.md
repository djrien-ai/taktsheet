# TaktSheet

**Open-Source PO & Contractor Time Governance Platform (Self-Hosted Enterprise FinOps Ledger)**

[![CI & Docker Smoke Test](https://github.com/djrien-ai/taktsheet/actions/workflows/deploy-pages.yml/badge.svg?branch=main)](https://github.com/djrien-ai/taktsheet/actions/workflows/deploy-pages.yml)
[![Latest Release](https://img.shields.io/github/v/release/djrien-ai/taktsheet?label=Release&color=025DA4)](https://github.com/djrien-ai/taktsheet/releases/latest)
[![Live Demo](https://img.shields.io/badge/Live_Demo-Explore_v0.4.0-15803D.svg)](https://djrien-ai.github.io/taktsheet/)
[![Docker GHCR](https://img.shields.io/badge/Docker-ghcr.io%2Fdjrien--ai%2Ftaktsheet-2496ED.svg?logo=docker&logoColor=white)](https://github.com/djrien-ai/taktsheet/pkgs/container/taktsheet)
[![TypeScript](https://img.shields.io/badge/100%25_TypeScript-Node_24_%2B_React_19-3178C6.svg)](./packages/core)
[![License: AGPLv3 + Commercial](https://img.shields.io/badge/License-AGPLv3_%2F_Commercial-025DA4.svg)](./LICENSE)
[![GitHub Stars](https://img.shields.io/github/stars/djrien-ai/taktsheet?style=flat&color=FF6200)](https://github.com/djrien-ai/taktsheet/stargazers)

[**Live Interactive Demo**](https://djrien-ai.github.io/taktsheet/) &bull; [**1-Command Docker Run**](#quick-start-self-hosted-production-or-demo) &bull; [**Why TaktSheet vs. Alternatives**](#how-taktsheet-compares-to-kimai-solidtime-clockify--excel) &bull; [**User Manual**](./docs/USER_MANUAL.md) &bull; [**Admin Manual**](./docs/ADMIN_MANUAL.md) &bull; [**Security**](./SECURITY.md) &bull; [**Changelog**](./CHANGELOG.md)

> **Try TaktSheet v0.4.0 right now in your browser (zero install, all 3 roles, `localStorage`-backed):**  
> **[Launch TaktSheet Live Interactive Demo](https://djrien-ai.github.io/taktsheet/)**

![TaktSheet v0.4.0 Animated Product Walkthrough](./docs/assets/taktsheet-demo.gif)

---

## Why TaktSheet Exists

Most companies manage millions in external contractor spend using one of two broken options:

1. **Fragile Excel spreadsheets or clunky legacy ERP portals** that nobody likes filling in, where PO overruns are only discovered after the invoice arrives.
2. **Freelancer stopwatch apps** (Clockify, Toggl, Harvest, Kimai, Solidtime) that track raw hours well, but have no concept of weighted overtime PO caps, dual-snapshot approval audits, or net-delta accounting exports.

**TaktSheet bridges that gap.** It is a fast, self-hosted monthly FinOps timesheet ledger built for consultants, team leads, and finance administrators:

- **Hard PO Budget Guardrails:** Track real-time weighted hours (`1.0x`, `1.5x`, `2.0x`, `0.0x`) with exact 3-decimal precision and stop PO overruns before a month is even submitted.
- **Full Version History & Safe Restore:** Every save, release, lead edit, and bulk import creates an immutable snapshot. Compare any version with 3-decimal diffs, restore in one click, and automatically notify consultants when a lead edits their sheet.
- **Dual-Snapshot Approvals:** Team Leads can fix coding or tariff mistakes without wiping out what the consultant originally submitted, backed by `HTTP 409` conflict protection and prior-month correction lines.
- **4-Step Bulk Upload & 1-Click Undo:** Import Daily or Monthly Matrix (`D01..D31`) CSV/Excel files with a Green/Orange/Red validation preview and one-click undo for Draft runs.
- **External-Safe vs. Internal A4 PDFs:** Hand agencies clean A4 sign-off PDFs grouped by Service Code and PO Reference, with zero internal project codes or cost centers exposed.
- **Zero Double-Billing Accounting Exports:** Every accounting export is locked as an immutable batch. Unlock and adjust a closed month later, and TaktSheet automatically generates exact `REGULAR`, `ADJUSTMENT`, and `REVERSAL` delta lines.

---

## How TaktSheet Compares to Kimai, Solidtime, Clockify & Excel

| Capability | TaktSheet | Kimai / Solidtime | Clockify / Harvest | Excel Templates |
| :--- | :---: | :---: | :---: | :---: |
| Self-hosted & 100% Open-Source (Zero vendor lock-in) | **Yes (AGPLv3)** | Yes | No (SaaS) | N/A |
| Monthly 31-day spreadsheet grid + `hh:mm` / `7u52` / 3-dec | **Yes** | Limited | Limited | Manual |
| Weighted PO Budget Caps (overtime `1.5x` / `2.0x` burn) | **Built-in (`R6`)** | No | No | Fragile formulas |
| Full Version History + 3-Decimal Diff + Reversible Restore | **Built-in** | No | No | File copies |
| Dual-Snapshot Approval (Team Lead edits keep original) | **Built-in** | No | No | No |
| 4-Step Bulk CSV/Excel Import + Traffic-Light + 1-Click Undo | **Built-in** | Basic | Paid / Basic | Copy-paste |
| External-Safe vs. Internal A4 PDF (strips internal codes) | **Built-in** | Single PDF | Single PDF | Manual redaction |
| Accounting Net-Delta Export (zero double-billing on unlock) | **Built-in** | No | No | Manual diffing |

---

## Who Is TaktSheet Built For?

- **Enterprise IT & PMO Teams** governing external contractors against fixed-hour Purchase Orders who need hard budget caps and audit trails before invoices arrive.
- **FinOps & Controlling Administrators** replacing fragile monthly Excel timesheet rollups or heavy ERP time-entry portals (such as SAP CATS) with a fast, self-hosted SQLite/Docker ledger.
- **Consultancies & Engineering Teams** that need agency-safe external PDF sign-offs alongside internal project/WBS cost allocation and prior-month correction lines.

---

## Quick Start (Self-Hosted Production or Demo)

### Option 1: 1-Command Docker Run (GHCR Prebuilt Image)
```bash
docker run -d --name taktsheet -p 3000:3000 \
  -v taktsheet_data:/data \
  -e TAKTSHEET_MODE=production \
  -e TAKTSHEET_AUTH_SECRET="$(openssl rand -hex 32)" \
  ghcr.io/djrien-ai/taktsheet:latest
```
Open **http://localhost:3000**. In `production` mode, the **First-Run Setup Wizard** initializes your clean SQLite WAL database and creates your first FinOps Administrator account with `scrypt`-hashed credentials and signed `HttpOnly` session cookies.

### Option 2: Docker Compose (Build From Source)
```bash
git clone https://github.com/djrien-ai/taktsheet.git
cd taktsheet
cp .env.example .env   # Set TAKTSHEET_MODE=production & TAKTSHEET_AUTH_SECRET
docker compose up -d --build
```

### Option 3: Local Development (Node 24+, Pure TypeScript, Zero Python)
```bash
npm install
npm test
npm run dev
```

---

## Documentation & Manuals

- **[User Manual](./docs/USER_MANUAL.md)** - Complete guide for Consultants & Team Leads: `hh:mm` / `7u52` / EU-decimal input, keyboard shortcuts, Version History & Restore, Prior-Month Corrections, External-Safe vs. Internal A4 PDF Printing, and Dual-Snapshot Audit Diff.
- **[Administrator Manual](./docs/ADMIN_MANUAL.md)** - First-Run Setup, Master Data CRUD, Branding/Logo/Themes, Bulk PO Paste, 4-Step Bulk Timesheet CSV/Excel Upload & 1-Click Undo, Operations & Safety Net Overrides, Net-Delta Exports, and License Activation.
- **[Server Deployment Guide](./docs/DEPLOYMENT.md)** - Docker Compose, GHCR container upgrades, Linux VPS, Caddy/Nginx HTTPS, and SQLite WAL online backups.
- **[Configuration Reference](./docs/CONFIGURATION.md)** - `.env` variables, two-tier validation rules `R1..R9`, and national public holiday calendars.
- **[Security Policy](./SECURITY.md)** | **[Changelog](./CHANGELOG.md)** | **[Contributing](./CONTRIBUTING.md)** | **[FAQ](./docs/FAQ.md)**

---

## Dual Licensing (GNU AGPLv3 + Bohan VOF Commercial License)

TaktSheet is dual-licensed by **Bohan VOF (Rien Scheerlinck)**:
- **Community Edition:** Licensed under the full canonical **GNU Affero General Public License v3.0** ([LICENSE](./LICENSE)).
- **Commercial License:** Available from **Bohan VOF** ([COMMERCIAL_LICENSE.md](./COMMERCIAL_LICENSE.md)) for closed-source modifications, SaaS/resale rights, white-label attribution removal, and Enterprise packs.

| Capability | Community Edition (`GNU AGPLv3`) | Commercial License (`Bohan VOF`) |
| :--- | :---: | :---: |
| Full Keyboard-First Grid, Version History, Bulk Wizard, `Ctrl+K` | Included | Included |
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
