# MVP Roadmap & New-Workspace Kick-Off Prompt

## 1. Phased Build Plan (Lean, Practical, Shippable)

### Phase 0 - Foundation & Developer Experience (Day 1)
- Pick a crisp open-source project name (e.g. **TimeLedger**, **TempoGrid**, **ChronoLedger**, **OpenSheet**, **PulseSheet**).
- Initialize a clean TypeScript monorepo (`pnpm` workspaces):
  - `apps/web` (React 19 + Vite + TypeScript + Tailwind CSS + shadcn/ui)
  - `apps/api` (Fastify/Hono + TypeScript + Drizzle ORM + SQLite default / PostgreSQL ready)
  - `packages/core` (shared Zod schemas, tariff calculator, validation rule engine `R1..R9`, `StorageAdapter` interface)
- Add `Dockerfile` + `docker-compose.yml` + seed script with realistic demo data (15 consultants, 3 teams, PO budgets, public holidays, 3 roles switchable in Demo Mode).

### Phase 1 - Consultant Experience (MVP Core)
- Login / Demo Role Switcher + Consultant Entry screen (`Week view` / `Full month` + `Show weekends`).
- 7-card live KPI strip + Unified Cost Object Value Help dialog.
- Entry helpers (*Copy from previous month*, *Fill week (8h)*, *Repeat last week*, *Add/Copy/Delete*).
- Real-time client + server validation (`R1..R6`), `Save Draft`, `Release`, `My Months` history, and A4 PDF export.

### Phase 2 - Team Lead / Approver Cockpit
- Approval Worklist with period, team, status, and search filters + 6 Team KPIs + Low PO alerts.
- 31-day Inspection Modal with tariff breakdown + PDF download.
- Batch Approve, Reject with mandatory comment, Approver Edit Mode (preserving immutable consultant snapshot), and configurable Unapprove.

### Phase 3 - FinOps Administration Cockpit
- Tab 1: Period Deadlines (+ 1-click *Initialize New Year*).
- Tab 2: PO Budgets (+ *Bulk Paste from Excel / CSV Upload*).
- Tab 3: Timesheet Unlock / Direct Override.
- Tab 4: Export Center (CSV / JSON / Accounting Webhook).
- Tab 5: Runtime System Parameters & Validation Rule Toggles + Audit Log Viewer.

### Phase 4 - Pluggable Adapters, Notifications & GitHub Launch
- Email notification hooks (SMTP / Microsoft Graph / Resend) for Release, Reject, and Deadline reminders.
- Optional **Microsoft 365 Adapter** (Entra ID OIDC SSO + SharePoint Lists / Graph storage) as proof of the pluggable `StorageAdapter`.
- Multilingual UI (`EN` / `NL` / `FR`) + polished GitHub README with live demo GIFs, Docker 1-liner, and MIT/Apache-2.0 license.

---

## 2. Ready-to-Use Kick-Off Prompt (for a Fresh Workspace)

When you open `C:\DevLocal\_Personal\Universal Timesheet Tool` as a new workspace, you can paste this prompt to kick off Phase 0 immediately:

```text
Read all 5 markdown files in this workspace (`README.md` and `01_` through `05_`).

Let's start building Phase 0 + Phase 1 of this open-source Universal Timesheet Tool (clean-room, zero employer-specific references):
1. Help me pick a short, memorable open-source project name (propose 5 options).
2. Scaffold the pnpm TypeScript monorepo (packages/core, apps/api with SQLite via Drizzle, apps/web with React + Vite + Tailwind + shadcn/ui) with a seed dataset and docker-compose.yml.
3. Build and run the working Consultant Time Entry UI locally so we can review it live in the browser.
```
