# Security Policy

## Supported Versions

Security fixes are provided for the latest minor release line of TaktSheet:

| Version | Supported |
| :--- | :---: |
| `0.4.x` | Yes |
| `< 0.4.0` | No |

## Architecture & Security Design

TaktSheet is designed for self-hosted, privacy-first enterprise FinOps deployments:

- **Zero external telemetry:** No analytics, no tracking pixels, and no phone-home license checks (commercial licenses use offline Ed25519 signature verification).
- **Production authentication & RBAC:** In `TAKTSHEET_MODE=production`, passwords are hashed with `scrypt` + per-user random salt, sessions use `HMAC-SHA256`-signed `HttpOnly` cookies, and every route enforces strict server-side RBAC and ownership checks (preventing IDOR and role spoofing).
- **Audit immutability & concurrency:** Every state transition and version snapshot is persisted inside ACID SQLite WAL transactions with `HTTP 409` optimistic concurrency protection.
- **CSV formula injection protection:** All exported accounting and result CSV files sanitize leading formula characters (`=`, `+`, `-`, `@`).

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report security concerns privately by emailing **[djrien@me.com](mailto:djrien@me.com)** with:

1. A clear description of the vulnerability and affected endpoints/components.
2. Steps to reproduce or a minimal proof of concept.
3. Any suggested mitigation if known.

You will receive an acknowledgement within 48 hours and a coordinated disclosure timeline once verified.
