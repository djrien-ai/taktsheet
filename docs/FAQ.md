# Frequently Asked Questions (FAQ)

### 1. What tech stack does TaktSheet use?
TaktSheet is a 100% **TypeScript** application built on **Node.js 24+** (`Fastify 5` + native ACID `node:sqlite`) and **React 19 + Tailwind CSS v4**. Everything packages into a single lightweight self-hosted Docker container with zero Python or external database runtime dependencies.

### 2. How is data stored? Does SQLite scale for a real company?
TaktSheet uses **SQLite in WAL (Write-Ahead Logging) mode** with strict ACID transactions (`BEGIN IMMEDIATE ... COMMIT`) and optimistic concurrency (`HTTP 409`). For monthly timesheeting (hundreds to several thousand users), SQLite WAL delivers sub-millisecond reads, zero external database maintenance, and trivial 1-file backups. Thanks to the pluggable `StorageAdapter` architecture, enterprise adapters (PostgreSQL, Microsoft 365 / SharePoint Zero-DB) plug in without changing UI or domain logic.

### 3. How does the Live Browser Demo work without a backend server?
The live demo runs TaktSheet's deterministic validation engine (`R1..R9`), tariff calculator, Dual-Snapshot lifecycle, Bulk Excel parser, and Net-Delta export locally in your browser using `localStorage`. Nothing you type in the demo is ever sent to any external server.

### 4. Does TaktSheet track my screen, mouse, or keystrokes?
**Never.** TaktSheet is strictly anti-surveillance. It is a FinOps time & PO governance ledger, not employee spyware.

### 5. Is TaktSheet open-source or commercially licensed?
TaktSheet is **proprietary commercial software** by **Bohan VOF (Rien Scheerlinck)**. You can evaluate all features and roles freely via the interactive browser demo at `https://djrien-ai.github.io/taktsheet/`. For a self-hosted production pilot, private Docker deployment access, White-Label branding, Entra ID SSO, M365 SharePoint Zero-DB, or native ERP Net-Delta connectors, contact **Rien Scheerlinck (Bohan VOF)** at [djrien@me.com](mailto:djrien@me.com) or [LinkedIn](https://www.linkedin.com/in/rienscheerlinck).

### 6. Do commercial license keys phone home to the internet?
**No.** License keys use offline **Ed25519 asymmetric cryptography**. Your server verifies Bohan VOF's signature locally with zero outbound network requests, making TaktSheet compatible with air-gapped and high-security corporate networks.

### 7. Is TaktSheet GDPR-compliant?
Because TaktSheet is 100% self-hosted on your own infrastructure (or inside your own Microsoft 365 tenant with the commercial Zero-DB adapter), **100% of employee and financial data remains inside your own security perimeter**. Zero third-party analytics or telemetry are included.
