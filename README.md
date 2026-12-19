# TaktSheet

**Self-Hosted PO & Contractor Time Governance Platform (Enterprise FinOps Ledger)**

[![Latest Release](https://img.shields.io/github/v/release/djrien-ai/taktsheet?label=Release&color=025DA4)](https://github.com/djrien-ai/taktsheet/releases/latest)
[![Live Demo](https://img.shields.io/badge/Live_Demo-Explore_v0.4.0-15803D.svg)](https://djrien-ai.github.io/taktsheet/)
[![License: Commercial](https://img.shields.io/badge/License-Commercial_/_All_Rights_Reserved-025DA4.svg)](./COMMERCIAL_LICENSE.md)
[![Contact](https://img.shields.io/badge/Contact-djrien%40me.com-13212F.svg)](mailto:djrien@me.com)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Rien_Scheerlinck-0A66C2.svg)](https://www.linkedin.com/in/rienscheerlinck)

[**Live Interactive Demo**](https://djrien-ai.github.io/taktsheet/) &bull; [**Why TaktSheet vs. Alternatives**](#how-taktsheet-compares-to-kimai-solidtime-clockify--excel) &bull; [**User Manual**](./docs/USER_MANUAL.md) &bull; [**Admin Manual**](./docs/ADMIN_MANUAL.md) &bull; [**Licensing & Pilots**](./COMMERCIAL_LICENSE.md) &bull; [**Security**](./SECURITY.md) &bull; [**Changelog**](./CHANGELOG.md)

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
| 100% Self-Hosted (Your Perimeter, Zero External Telemetry) | **Yes (Docker / On-Prem)** | Yes | No (SaaS) | N/A |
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
- **FinOps & Controlling Administrators** replacing fragile monthly Excel timesheet rollups or heavy ERP time-entry portals (such as SAP CATS) with a fast, self-hosted Docker ledger.
- **Consultancies & Engineering Teams** that need agency-safe external PDF sign-offs alongside internal project/WBS cost allocation and prior-month correction lines.

---

## Live Interactive Demo vs. Self-Hosted Enterprise Deployment

- **Instant Browser Demo (Free Evaluation):** Explore all 3 roles (Consultant, Team Lead, FinOps Admin) immediately at **[djrien-ai.github.io/taktsheet](https://djrien-ai.github.io/taktsheet/)**. Everything runs locally in your browser via `localStorage`, with zero data sent to any server.
- **Self-Hosted Production Deployment:** TaktSheet ships as a lightweight, air-gap-ready self-hosted Docker container (SQLite WAL or enterprise storage adapters) with offline Ed25519 cryptographic license keys and zero phone-home telemetry.
- **Interested in an Enterprise Pilot or Self-Hosted Evaluation?** Contact **Rien Scheerlinck (Bohan VOF)** directly:
  - **Email:** [djrien@me.com](mailto:djrien@me.com)
  - **LinkedIn:** [Rien Scheerlinck](https://www.linkedin.com/in/rienscheerlinck)

---

## Documentation & Manuals

- **[User Manual](./docs/USER_MANUAL.md)** - Complete guide for Consultants & Team Leads: `hh:mm` / `7u52` / EU-decimal input, keyboard shortcuts, Version History & Restore, Prior-Month Corrections, External-Safe vs. Internal A4 PDF Printing, and Dual-Snapshot Audit Diff.
- **[Administrator Manual](./docs/ADMIN_MANUAL.md)** - First-Run Setup, Master Data CRUD, Branding/Logo/Themes, Bulk PO Paste, 4-Step Bulk Timesheet CSV/Excel Upload & 1-Click Undo, Operations & Safety Net Overrides, Net-Delta Exports, and License Activation.
- **[Commercial Licensing & Enterprise Packs](./COMMERCIAL_LICENSE.md)** - Deployment tiers, offline Ed25519 license keys, and enterprise add-ons.
- **[Security Policy](./SECURITY.md)** | **[Changelog](./CHANGELOG.md)** | **[FAQ](./docs/FAQ.md)** | **[Legal Disclaimer](./DISCLAIMER.md)**

---

## Commercial Licensing (Bohan VOF)

TaktSheet is proprietary commercial software authored and licensed by **Bohan VOF (Rien Scheerlinck)**.

| Capability | Standard Commercial | Enterprise Edition |
| :--- | :---: | :---: |
| Full Keyboard-First Grid, Version History, Bulk Wizard, `Ctrl+K` | Included | Included |
| Weighted PO Caps, Dual-Snapshot Audit Diff & Net-Delta CSV Export | Included | Included |
| Master Data CRUD, Custom Logo, Themes & Production Login (`scrypt` + RBAC) | Included | Included |
| Private Docker Container Deployment & Offline Ed25519 License Key | Included | Included |
| **Full White-Label Attribution Removal (`WHITE_LABEL`)** | Add-on | **Included** |
| **Microsoft Entra ID / SAML 2.0 SSO (`SSO_ENTRA`)** | Add-on | **Included** |
| **Microsoft 365 / SharePoint Zero-DB Adapter (`M365_ZERO_DB`)** | Add-on | **Included** |
| **Native SAP / Odoo / Exact Net-Delta Connectors (`ERP_CONNECTORS`)** | Add-on | **Included** |
| **Priority SLA, Security Questionnaire & Architecture Support** | Add-on | **Included** |

- Read full licensing details in **[COMMERCIAL_LICENSE.md](./COMMERCIAL_LICENSE.md)** and legal terms in **[DISCLAIMER.md](./DISCLAIMER.md)**.
- **Request a Pilot, Demo Walkthrough, or Commercial License:** [djrien@me.com](mailto:djrien@me.com) | [LinkedIn (Rien Scheerlinck)](https://www.linkedin.com/in/rienscheerlinck)

---

## Copyright & Clean-Room Notice

Copyright 2026 **Rien Scheerlinck (Bohan VOF)**. All rights reserved. TaktSheet is an independently authored, 100% clean-room software product. Source code is proprietary and closed-source; this public repository hosts documentation, release notes, issue tracking, and the interactive browser demo only. See [COMMERCIAL_LICENSE.md](./COMMERCIAL_LICENSE.md) and [DISCLAIMER.md](./DISCLAIMER.md).
