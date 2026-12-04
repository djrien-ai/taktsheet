# TaktSheet

**Open-Source PO & Contractor Time Governance Platform (Self-Hosted Enterprise FinOps Ledger)**

[![License](https://img.shields.io/badge/License-Apache_2.0-025DA4.svg)](./LICENSE)
[![Live Demo](https://img.shields.io/badge/Live_Interactive_Demo-GitHub_Pages-15803D.svg)](https://djrien-ai.github.io/taktsheet/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Monorepo-3178C6.svg)](./packages/core)
[![Docker](https://img.shields.io/badge/Self--Host-Docker_Compose-2496ED.svg)](./docker-compose.yml)

> **Try the full app right now in your browser (zero install, all 3 roles):**  
> **[Launch TaktSheet Live Interactive Demo](https://djrien-ai.github.io/taktsheet/)**

---

## Why TaktSheet Exists

Organizations invest millions in ERP platforms, yet still govern external contractors and Purchase Order (PO) budgets through fragile Excel sheets or clunky 1990s enterprise portals. Meanwhile, modern SaaS timers (Clockify, Toggl, Harvest) and open-source trackers (Solidtime, Traggo) were designed as **freelancer stopwatches**, not **monthly FinOps governance ledgers**.

**TaktSheet** bridges that gap with a fast, 100% deterministic, self-hostable TypeScript platform built around four enterprise mechanics missing from almost every timer app:

1. **Live Weighted PO Guardrails:** Track standard (`1.0x`), Saturday (`1.5x`), Sunday/Public Holiday (`2.0x`), Night (`1.5x`), and On-Call (`0.0x`) hours with real-time remaining PO balance enforcement directly inside the entry grid.
2. **Dual-Snapshot Audit Lifecycle:** When a consultant releases a month, TaktSheet freezes an immutable `SUBMITTED_SNAPSHOT` and opens a `WORKING_APPROVED` layer. Team Leads can fix coding or tariff mistakes before approving without destroying what the consultant originally submitted, complete with side-by-side **Audit Diff** and `HTTP 409` optimistic concurrency protection.
3. **FinOps Bulk Excel Paste & Working-Day Cutoffs:** Paste hundreds of PO balances straight from Microsoft Excel (auto-detecting TAB/CSV, European `378,50` decimals, duplicates, and unknown IDs with a live dry-run diff) and initialize 12-month working-day cutoffs with built-in country public holiday calendars (`BE`, `NL`, `FR`, `DE`, `US`).
4. **Accounting Net-Delta Export (Zero Double-Billing):** Every accounting export commits an immutable batch. If FinOps unlocks and edits a previously exported month, the next export automatically computes exact net deltas (`REGULAR`, `ADJUSTMENT`, `REVERSAL`) so downstream ERP and payroll systems never double-count hours.

---

## 30-Second Self-Hosting (Docker)

```bash
git clone https://github.com/djrien-ai/taktsheet.git
cd taktsheet
docker compose up -d
```

Open **http://localhost:3000** to run TaktSheet with an ACID SQLite database persisted in a Docker volume.

### Local Development (Node 24+)

```bash
npm install
npm test
npm run dev
```

- Frontend (Vite + React 19 + Tailwind CSS): `http://localhost:5173`
- Backend API (Fastify 5 + native ACID `node:sqlite`): `http://localhost:3001`

---

## Architecture: Pluggable `StorageAdapter`

TaktSheet keeps all business math, tariff weighting, holiday calendars, and validation rules (`R1..R9`) inside `@taktsheet/core` so the exact same deterministic engine runs in the browser and on the server.

```text
+-------------------------------------------------------------------+
|  Modern Web UI (React 19 + TypeScript + Tailwind CSS)             |
|  1. Consultant Entry Grid + Live PO Bar + My Months + A4 PDF      |
|  2. Team Lead Approval Cockpit + Dual-Snapshot Audit Diff         |
|  3. FinOps Admin Cockpit (Cutoffs, Bulk Excel PO, Net-Delta CSV)  |
+---------------------------------+---------------------------------+
                                  |
+---------------------------------v---------------------------------+
|  @taktsheet/core (100% Deterministic Domain & Rule Engine R1..R9) |
|  - Tariff Weighting & PO Cap Guard                                |
|  - Dual-Snapshot Lifecycle & Optimistic Concurrency (HTTP 409)    |
|  - Accounting Net-Delta Calculator & Bulk Excel PO Parser         |
+---------------------------------+---------------------------------+
                                  | Pluggable StorageAdapter Interface
         +------------------------+------------------------+
         v                        v                        v
[BrowserDemoAdapter]    [SqliteStorageAdapter]   [Enterprise Adapters]
GitHub Pages Live Demo  1-Command Docker / WAL   M365 SharePoint Zero-DB
(LocalStorage, 0-setup) (ACID Transactions)      Entra ID SSO & ERP Sync
```

---

## Open-Core Model & Enterprise Add-Ons

TaktSheet Core is licensed under **Apache License 2.0** so teams can adopt, audit, and self-host it freely with enterprise-grade patent protection.

| Capability | TaktSheet Core (Apache 2.0) | Enterprise Add-Ons (Bohan VOF) |
| :--- | :---: | :---: |
| Keyboard-First Consultant Grid (Week / Full Month) | Included | Included |
| Weighted PO Budget Caps (`1.0x / 1.5x / 2.0x / 0.0x`) | Included | Included |
| Dual-Snapshot Audit Diff & `HTTP 409` Concurrency Guard | Included | Included |
| Bulk Excel PO Paste & Country Holiday Working-Day Cutoffs | Included | Included |
| Accounting Net-Delta CSV Export & A4 PDF Audit Report | Included | Included |
| 1-Command Docker (SQLite) & Live Browser Demo Adapter | Included | Included |
| Optional Local MCP Server for AI Calendar Drafting (Roadmap v1.1) | Included | Included |
| **Microsoft Entra ID / SAML SSO & Corporate RBAC** | - | Commercial |
| **Microsoft 365 / SharePoint Zero-DB Storage Adapter** | - | Commercial |
| **Native SAP / Odoo / Exact Net-Delta ERP Connectors & SLA** | - | Commercial |

Interested in an Enterprise pilot (M365 Zero-DB, Entra ID SSO, or SAP Net-Delta integration)? Reach out via **Bohan VOF** (`https://github.com/djrien-ai`).

---

## Architecture & Strategy Documentation

Detailed clean-room design documents are available in [`docs/`](./docs):
- [01 - Project Vision & Architecture](./docs/01_PROJECT_VISION_AND_ARCHITECTURE.md)
- [02 - Functional Spec & Domain Model](./docs/02_FUNCTIONAL_SPEC_AND_DOMAIN_MODEL.md)
- [03 - MVP Roadmap](./docs/03_MVP_ROADMAP_AND_FIRST_SESSION_PROMPT.md)
- [04 - UI Wireframes & Screen Behavior](./docs/04_UI_WIREFRAMES_AND_SCREEN_BEHAVIOR.md)
- [05 - Business Logic & Edge Cases](./docs/05_BUSINESS_LOGIC_AND_EDGE_CASES.md)
- [06 - Market Strategy & Expert Roundtable](./docs/06_MARKET_STRATEGY_AND_EXPERT_PANEL.md)

---

## Clean-Room Notice & License

TaktSheet is an independent, 100% clean-room open-source project authored by **Rien Scheerlinck (Bohan VOF)** and licensed under the **Apache License 2.0**. See [`LICENSE`](./LICENSE) for details.
