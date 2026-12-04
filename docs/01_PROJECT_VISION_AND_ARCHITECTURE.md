# Universal Timesheet Tool - Project Vision & Architecture

**Author:** Rien Scheerlinck  
**Created:** 3 December 2026  
**Workspace:** `C:\DevLocal\_Personal\Universal Timesheet Tool`  
**Status:** Concept & Blueprint (Clean-Room Open-Source Side Project)

---

## 1. The Core Idea

Most companies struggle with time registration for external consultants and project teams:
- Either they are stuck in legacy ERP spreadsheets / clunky enterprise portals,
- Or they look at SaaS timer apps (Clockify, Toggl, Harvest) and open-source tools (Kimai, Solidtime) that were designed as **freelancer stopwatches** rather than **enterprise monthly FinOps time registration**.

**Goal:** Build an open-source, self-hostable **Universal Timesheet Framework** on GitHub (clean-room, zero employer-specific code) that any organization can deploy in minutes, customize via configuration rather than code rewrites, and plug into their existing identity and accounting landscape.

Think of it as the **open-source Plane / GitLab / n8n of monthly project timesheeting**:
- Beautiful, fast, zero-friction web UI for Consultants, Team Leads, and FinOps Administrators.
- Real enterprise governance out of the box (PO budgets, tariff multipliers, period cutoffs, immutable audit snapshots, rule-based validation).
- **Pluggable backend adapters** so small teams can run it in 30 seconds with zero heavy infrastructure, while larger companies can connect PostgreSQL, Microsoft 365, or ERP webhooks.

---

## 2. Evaluation: Can E-mail (Gmail / Exchange) Serve as a Backend?

A core question during ideation was: *"Could a company simply plug in a Gmail or Exchange mailbox as a lightweight backend to store timesheets and coordinate approvals between tabs?"*

### Technical Verdict
- **As a database / primary state store: No (strongly discouraged).**
  1. **No ACID transactions or locking:** Concurrent edits (Consultant vs. Team Lead) or PO budget deductions quickly cause race conditions and double bookings.
  2. **Security & GDPR risk:** Sharing a mailbox across users exposes salary/rate/hour data; enterprise InfoSec teams rarely grant broad IMAP/Graph mailbox write access to a third-party app.
  3. **Performance & API throttling:** Aggregating hundreds of users across 12 months (worklists, PO consumption, yearly reports) across thousands of emails is slow and hits Gmail/Exchange rate limits.
- **As a notification & 1-click approval channel: Yes (huge value!).**
  - Send clean transactional emails (or Outlook Actionable Messages / Slack / Teams cards) when a timesheet is Released, Rejected, or approaching cutoff, with deep links straight into the web cockpit, while all state lives in a real lightweight database.

---

## 3. Recommended Architecture: Pluggable Storage Adapter Model

To achieve the **"zero heavy infrastructure, plug-and-play anywhere"** goal without the pitfalls of email-as-a-database, decouple the UI and Domain Engine from storage via a single **Storage Adapter Interface**:

```text
+-------------------------------------------------------------------+
|  Modern Web Frontend (React + TypeScript + Tailwind / shadcn-ui)  |
|  - Consultant Entry (Week / Full-Month Grid + 7 KPIs)             |
|  - Team Lead Approval Worklist + 31-Day Inspection + Edit Mode    |
|  - FinOps Admin Cockpit (Cutoffs, Bulk PO Paste, Unlock, Rules)   |
+---------------------------------+---------------------------------+
                                  | REST / JSON API (OpenAPI)
+---------------------------------v---------------------------------+
|  Core Domain & Validation Engine (TypeScript / Node or FastAPI)   |
|  - Configurable Validation Rules (R1..R9)                         |
|  - Tariff Weighting Calculator (1.0x / 1.5x / 2.0x / 0.0x)        |
|  - Immutable Audit Trail & Optimistic Concurrency Guard           |
+---------------------------------+---------------------------------+
                                  | Pluggable StorageAdapter Interface
       +--------------------------+--------------------------+
       v                          v                          v
[Adapter 1: Default]      [Adapter 2: M365 Zero-DB]   [Adapter 3: Enterprise]
SQLite / PostgreSQL       SharePoint Lists / Graph    ERP / Webhook / REST
(1-command Docker)        + Entra ID SSO              (SAP, Odoo, Exact, Jira)
```

### Why This Wins
1. **30-second self-hosting (Adapter 1 - SQLite / PostgreSQL):** Anyone can launch the entire platform with `docker compose up` on a laptop, NAS, or $5 VPS. Full ACID transactions, zero concurrency bugs, handles 5,000+ users effortlessly.
2. **Corporate zero-server option (Adapter 2 - Microsoft 365):** The real enterprise answer to the Exchange idea. Companies already paying for M365 get Entra ID SSO and row-level permissions without provisioning a standalone database server.
3. **Enterprise extensibility (Adapter 3 - ERP & Accounting Connectors):** Clean export/sync plugins (CSV, Excel, REST webhooks, Odoo, Exact, Jira Tempo, SAP OData) for billing and payroll.

---

## 4. Market Positioning & Open-Core Opportunity

### Existing Landscape
- **Freelancer / Agency timers:** Clockify, Toggl Track, Harvest, Kimai (open-source PHP), Solidtime (open-source Laravel/Vue). Strong on start/stop timers; weak on monthly PO governance.
- **Enterprise suites:** Jira Tempo, SAP CATS, Workday, Clarity. Expensive, slow UX, rigid customization.

### The Unserved Niche (Differentiator)
**Monthly FinOps & Consultant Time Registration** built for IT departments, engineering firms, and consultancies managing external contractors against Purchase Orders:
1. **Real-time weighted PO budget tracking** visible directly inside the entry screen and approval worklist.
2. **Dual-snapshot audit workflow:** Team Leads can fix small booking mistakes before approving while keeping the consultant's original submitted snapshot immutable for audit.
3. **No-code configurable rule engine & tariff weights** (JSON / Admin UI) so every company adapts rules to its own country/labor law (Belgian holidays, weekend premiums, max daily hours, cost-object combinations).
4. **1-click FinOps ergonomics:** Bulk paste 500+ PO balances straight from Excel, Copy-from-Previous-Month, Fill-Week (8h), and instant A4 PDF reports.

### Licensing & Sustainability (Open-Core Model)
- **Core platform (MIT or Apache 2.0):** 100% free open-source on GitHub (Consultant, Team Lead, Admin, SQLite/Postgres, CSV/PDF export, rule engine) to maximize adoption and contributors.
- **Optional Enterprise add-ons later:** Managed cloud hosting, SAML/OIDC enterprise SSO packs, ERP connectors, priority support.

---

## 5. Recommended Modern Tech Stack (Clean-Room)

| Layer | Recommended Choice | Why |
| :--- | :--- | :--- |
| **Frontend** | **React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui** | Fast, mobile-friendly, massive GitHub contributor pool, crisp enterprise data tables (TanStack Table), easy i18n (`EN` / `FR` / `NL` / `DE`). |
| **Backend API** | **TypeScript (Fastify / NestJS / Hono)** OR **Python (FastAPI)** | TypeScript gives 1 unified language across frontend + backend + shared validation schemas (`Zod`); FastAPI is great if preferring Python data tooling. **Recommendation: TypeScript full-stack (monorepo with pnpm)** so validation rules run identically on client and server! |
| **Database & ORM** | **PostgreSQL + SQLite (via Drizzle ORM or Prisma)** | Zero-setup SQLite for single-node/demo; seamless PostgreSQL for production teams. |
| **Auth** | **Local Email/Password + OIDC / OAuth2 (Entra ID, Google, Keycloak)** | Works locally out of the box; plugs cleanly into corporate SSO. |
| **PDF Export** | **React-PDF or server-side Playwright / WeasyPrint** | Crisp A4 monthly approval reports matching enterprise audit standards. |
| **Deployment** | **Single `docker-compose.yml` + Dockerfile** | One-command setup for evaluators and self-hosters. |

---

## 6. Clean-Room IP Hygiene Rule

This side project is developed strictly in personal time as a **100% clean-room implementation**:
- Never copy source code, scripts, credentials, branding, or SAP-specific table/object names from any employer project.
- Only generic architectural principles, domain workflows, and UX best practices are applied here.
