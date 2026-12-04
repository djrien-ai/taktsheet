# TaktSheet Server Deployment Guide

This guide explains how to deploy TaktSheet on your own Linux VPS, corporate VM, or internal Docker host with persistent ACID SQLite storage, HTTPS, and automated backups.

---

## 1. Prerequisites
- **Option A (Recommended): Docker & Docker Compose v2** on any Linux/Windows/macOS server (1 vCPU, 512 MB RAM is enough for 500+ users).
- **Option B (Bare Metal): Node.js 24+** (`node -v` >= 24.x, which includes native ACID `node:sqlite` with zero C++ compiler requirements).
- No Python, PHP, Java, or external database server is required.

---

## 2. Production Deployment with Docker Compose (5 Minutes)

1. **Clone the repository and create your `.env` file:**
   ```bash
   git clone https://github.com/djrien-ai/taktsheet.git
   cd taktsheet
   cp .env.example .env
   ```

2. **Generate a strong session secret and configure `.env`:**
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Edit `.env`:
   ```env
   TAKTSHEET_MODE=production
   PORT=3000
   TAKTSHEET_AUTH_SECRET=<paste-your-64-char-hex-secret>
   COOKIE_SECURE=true
   TAKTSHEET_LICENSE_KEY=
   ```

3. **Build and launch TaktSheet:**
   ```bash
   docker compose up -d --build
   ```

4. **Complete the First-Run Setup Wizard:**
   Open `https://timesheet.yourcompany.com` (or `http://<server-ip>:3000`). Because `TAKTSHEET_MODE=production` starts with a clean empty database, TaktSheet launches the **Production Setup Wizard**:
   - Enter your company name, country holiday calendar, and brand color.
   - Create the first **FinOps Administrator** email and password.
   - Sign in automatically and load your Master Data (Teams, Users, Booking Objects, PO Budgets).

---

## 3. HTTPS Reverse Proxy (Caddy Example)

Never expose plain HTTP to the internet in production. **Caddy** provides automatic Let's Encrypt TLS certificates in 4 lines:

```caddyfile
timesheet.yourcompany.com {
    reverse_proxy 127.0.0.1:3000
}
```

Or with **Nginx**:
```nginx
server {
    listen 443 ssl http2;
    server_name timesheet.yourcompany.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

---

## 4. Database Architecture, Backups & Restore

TaktSheet stores all state in a single ACID **SQLite WAL-mode** database mounted at `/data/taktsheet.db` inside the Docker volume `taktsheet_data`.

### Automated Safe Online Backup (Daily Cron)
```bash
# Backup SQLite safely while TaktSheet is running
docker exec taktsheet node -e "
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync('/data/taktsheet.db');
  db.exec(\"VACUUM INTO '/data/backup-' + new Date().toISOString().slice(0,10) + '.db'\");
"
```

Copy `/data/backup-YYYY-MM-DD.db` off-server to encrypted S3/Azure Blob/NAS storage.

### Zero-Friction Upgrades
```bash
cd taktsheet
git pull origin main
docker compose up -d --build
```
TaktSheet automatically runs safe forward schema migrations on startup without touching existing data.
