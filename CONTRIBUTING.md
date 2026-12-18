# Contributing to TaktSheet

Thank you for your interest in contributing to **TaktSheet**!

## Clean-Room & Licensing Policy

TaktSheet is dual-licensed by **Bohan VOF (Rien Scheerlinck)** under **GNU AGPLv3** and a Commercial License.
- Keep all code, copy, and examples **100% vendor-neutral and clean-room** (no proprietary customer names, ERP credentials, or closed-source code).
- Preserve parity across `@taktsheet/core` (types, math, validator, demoAdapter), `@taktsheet/api` (SQLite adapter & Fastify REST routes), and `@taktsheet/web` (React 19 UI).

## Local Development Setup

Requirements: **Node.js 24+** (uses native `node:sqlite`, zero native C++ build steps, zero Python).

```bash
git clone https://github.com/djrien-ai/taktsheet.git
cd taktsheet
npm install
npm test
npm run dev
```

- Frontend dev server: `http://localhost:5173`
- API dev server (SQLite demo mode): `http://localhost:3001`

## Quality Checklist Before Opening a PR

1. Run the full workspace build: `npm run build`
2. Verify the GitHub Pages demo build: `npm run build:pages`
3. Run all deterministic core & SQLite API tests: `npm test`
4. Add unit/integration tests in `packages/core/src/core.test.ts` and `apps/api/src/api.test.ts` for any new business rule, endpoint, or bug fix.
5. Keep PRs focused and include a short summary of what changed and how it was tested.

## Ways to Help

- Report bugs or real-world FinOps edge cases via GitHub Issues.
- Suggest new national public holiday calendars or ERP export formats via GitHub Discussions.
- Star the repository or share how your team uses TaktSheet to govern contractor PO budgets.
