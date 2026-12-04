# Frequently Asked Questions (FAQ)

### 1. What tech stack does TaktSheet use? Is Python required?
No Python is used. TaktSheet is a 100% **TypeScript monorepo** running on **Node.js 24+** (`Fastify 5` + native ACID `node:sqlite`) and **React 19 + Tailwind CSS v4**. Everything builds into a single lightweight Docker container.

### 2. How is data stored? Does SQLite scale for a real company?
TaktSheet uses **SQLite in WAL (Write-Ahead Logging) mode** with strict ACID transactions (`BEGIN IMMEDIATE ... COMMIT`) and optimistic concurrency (`HTTP 409`). For monthly timesheeting (hundreds to several thousand users), SQLite WAL delivers sub-millisecond reads, zero external database maintenance, and trivial 1-file backups. Thanks to the pluggable `StorageAdapter` interface, enterprise adapters (PostgreSQL, Microsoft 365 / SharePoint Zero-DB) plug in without changing UI or domain logic.

### 3. How does the GitHub Pages Live Demo work without a backend server?
Because `@taktsheet/core` is 100% pure TypeScript, the GitHub Pages demo runs the exact same deterministic validation engine (`R1..R9`), tariff calculator, Dual-Snapshot lifecycle, Bulk Excel parser, and Net-Delta export using `BrowserDemoAdapter` backed by your browser's `localStorage`. Nothing you type in the demo is ever sent to any external server.

### 4. Does TaktSheet track my screen, mouse, or keystrokes?
**Never.** TaktSheet is strictly anti-surveillance. It is a FinOps time & PO governance ledger, not employee spyware.

### 5. What is the difference between GNU AGPLv3 and the Bohan VOF Commercial License?
- **GNU AGPLv3 (Free):** You can inspect, clone, and self-host TaktSheet Community Edition freely. If you modify TaktSheet and make it available over a network (including SaaS or hosted services), AGPLv3 Section 13 legally requires you to open-source your complete modified source code under AGPLv3 and preserve copyright/attribution notices.
- **Commercial License (Bohan VOF):** Grants exemption from AGPLv3 copyleft obligations, enables full White-Label branding removal, and unlocks enterprise modules (Entra ID SSO, M365 SharePoint Zero-DB, native ERP Net-Delta connectors, Priority SLA). Contact **Rien Scheerlinck (Bohan VOF)** at [djrien@me.com](mailto:djrien@me.com) or [LinkedIn](https://www.linkedin.com/in/rienscheerlinck).

### 6. Do commercial license keys phone home to the internet?
**No.** License keys use offline **Ed25519 asymmetric cryptography**. Your server verifies Bohan VOF's signature locally with zero outbound network requests, making TaktSheet compatible with air-gapped and high-security corporate networks.

### 7. Is TaktSheet GDPR-compliant?
Because TaktSheet is 100% self-hosted on your own infrastructure (or inside your own Microsoft 365 tenant with the commercial Zero-DB adapter), **100% of employee and financial data remains inside your own security perimeter**. Zero third-party analytics or telemetry are included.
