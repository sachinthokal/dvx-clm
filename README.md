<div align="center">

# 🔐 DVX-CLM
### DevOpsVaultX Central License Manager

**100% Free, Independent, Hardware-Bound Software Licensing Platform**  
Powered by **Cloudflare Workers + D1** (Edge API) & **React + TypeScript + Vite** (GitHub Pages Admin Portal)

[![Cloudflare Workers](https://img.shields.io/badge/Backend-Cloudflare%20Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Cloudflare D1](https://img.shields.io/badge/Database-Cloudflare%20D1%20SQLite-F38020?style=for-the-badge&logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![Admin UI](https://img.shields.io/badge/Admin%20UI-React%20%2B%20Vite-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://vitejs.dev/)
[![Crypto](https://img.shields.io/badge/Signing-Ed25519%20WebCrypto-10B981?style=for-the-badge&logo=letsencrypt&logoColor=white)](#-security-architecture)
[![Hosted on GitHub Pages](https://img.shields.io/badge/Frontend-GitHub%20Pages-222222?style=for-the-badge&logo=github&logoColor=white)](https://pages.github.com/)
[![License](https://img.shields.io/badge/License-Proprietary%20%7C%20All%20Rights%20Reserved-EF4444?style=for-the-badge)](#-license--ownership)

[Admin Portal](https://clm.devopsvaultx.com/) • [API Health](https://clm-api.devopsvaultx.com/health) • [License Contract](#-universal-license-contract) • [API Reference](#-rest-api-reference) • [Deployment Guide](#-deployment--operations)

</div>

---

## ✨ Overview

**DVX-CLM** is a zero-cost, self-hosted licensing authority designed for desktop, POS, CLI, and on-premise applications. It issues cryptographically signed **Ed25519** licenses that client applications can verify **100% offline** using only an embedded public key, while giving administrators a fast global dashboard to issue, renew, revoke, audit, and verify licenses.

### Live Production Endpoints
| Component | URL | Hosting |
| :--- | :--- | :--- |
| **Admin Portal UI** | `https://clm.devopsvaultx.com/` | GitHub Pages (Auto-deployed via Actions) |
| **License API & Signer** | `https://clm-api.devopsvaultx.com` | Cloudflare Workers + D1 Edge SQLite |

---

## 🏗 Architecture

```mermaid
flowchart LR
    Admin["Admin Browser\n(Bearer ADMIN_TOKEN)"] -->|HTTPS + CORS| UI["Admin Portal\nclm.devopsvaultx.com"]
    UI -->|REST JSON + Bearer Auth| Worker["Cloudflare Worker\nclm-api.devopsvaultx.com"]
    Worker -->|Ed25519 PKCS8 Sign| Crypto["Web Crypto API\n(Zero Runtime Deps)"]
    Worker -->|SQL Queries + Audit Log| D1[("Cloudflare D1\nlicenses + license_events")]
    Client["Client App\n(Offline Verification)"] -.->|Verifies payload + sig\nwith Embedded Public Key| Crypto
```

### Key Highlights
- **Zero Runtime Dependencies in Worker:** Pure TypeScript on Cloudflare Workers using native `crypto.subtle` Ed25519 signing and prepared D1 statements.
- **Zero Secrets in Git:** Private signing keys and admin tokens live exclusively in Cloudflare Worker Secrets (`wrangler secret put`).
- **Full Audit Trail:** Every `ISSUED`, `RENEWED`, `REVOKED`, and `REACTIVATED` action is recorded in `license_events`.
- **1-Paste & File Activation:** Issues both separate `payload` + `sig` and a Combined Bundle JSON (`.lic.json` downloadable).

---

## 📜 Universal License Contract

All client applications must validate against this exact contract.

### 1. Client Device ID Format
- **Standard Hardware Binding:** `DVXCLM-XXX-XXXX` (e.g., `DVXCLM-A1B-2C3D`, derived on client apps from SHA-256 of the Motherboard UUID).
- **Wildcard (`*`):** Rejected by default on both issue and renew unless `allowWildcard: true` is explicitly enabled.

### 2. Supported Plans
| Plan ID | Duration | Days | Use Case |
| :--- | :--- | :---: | :--- |
| `TRIAL_14D` | 14 Days | `14` | Evaluation & onboarding |
| `SHORT_30D` | 30 Days | `30` | Monthly / short-term |
| `ANNUAL_1Y` | 1 Year | `365` | Standard annual license |
| `BIENNIAL_2Y` | 2 Years | `730` | Multi-year discount |
| `LONG_3Y` | 3 Years | `1095` | Long-term enterprise |

### 3. Compact `payload` + `sig` & Combined Bundle

**Compact `payload`** — Minified UTF-8 JSON string with exact short keys (`lid`, `app`, `dev`, `plan`, `exp`, `cust`, `iat`) and UTC ISO-8601 timestamps (`YYYY-MM-DDTHH:mm:ssZ`):
```json
{"lid":"LIC-2026-0001","app":"retail-pos","dev":"DVXCLM-A1B-2C3D","plan":"ANNUAL_1Y","exp":"2027-12-25T00:00:00Z","cust":"Om Sai Brand Home","iat":"2026-12-25T00:00:00Z"}
```

**`sig`** — Base64-encoded **Ed25519** signature computed over the exact UTF-8 bytes of `payload`.

**Combined Bundle** — Single JSON wrapper for 1-paste activation:
```json
{
  "payload": "{\"lid\":\"LIC-2026-0001\",\"app\":\"retail-pos\",\"dev\":\"DVXCLM-A1B-2C3D\",\"plan\":\"ANNUAL_1Y\",\"exp\":\"2027-12-25T00:00:00Z\",\"cust\":\"Om Sai Brand Home\",\"iat\":\"2026-12-25T00:00:00Z\"}",
  "sig": "<BASE64_ED25519_SIGNATURE>"
}
```

---

## 🔌 REST API Reference

### Public Endpoints
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health check, supported plans, and UTC timestamp |
| `GET` | `/api/public-key` | Returns Ed25519 public key in **SPKI Base64** and **PEM** formats |
| `POST` | `/api/licenses/verify` | Verifies `{ payload, sig }` or `{ bundle }` cryptographically + checks D1 revocation/expiry |

### Protected Admin Endpoints (`Authorization: Bearer <ADMIN_TOKEN>`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/auth/check` | Validates admin bearer token |
| `GET` | `/api/stats` | Dashboard KPIs (`total`, `active`, `expiringSoon`, `expired`, `revoked`, `byPlan`, `byApp`) |
| `GET` | `/api/licenses` | Search & filter licenses (`q`, `app`, `plan`, `status`, `limit`, `offset`) |
| `POST` | `/api/licenses` | Issue & sign a new license (auto-generates `LIC-YYYY-NNNN` if `lid` omitted) |
| `GET` | `/api/licenses/:lid` | Fetch license details, bundle, and `license_events` audit history |
| `POST` | `/api/licenses/:lid/renew` | Renew license with a new plan (optionally extending from current `exp`), re-signs bundle |
| `POST` | `/api/licenses/:lid/revoke` | Revoke license with optional `reason` |
| `POST` | `/api/licenses/:lid/reactivate` | Reactivate a previously revoked license |

---

## 🔒 Security Architecture

| Layer | Protection |
| :--- | :--- |
| **Signing Key** | `ED25519_PRIVATE_KEY` (PKCS8 Base64) stored only in Cloudflare Worker Secrets — never in Git |
| **Admin Auth** | `ADMIN_TOKEN` verified with constant-time byte comparison to prevent timing side-channels |
| **CORS Policy** | Strict `ALLOWED_ORIGIN` allowlist (`clm.devopsvaultx.com`, `sachinthokal.github.io`, `localhost:5173`) |
| **Browser Storage** | Admin token stored in `sessionStorage` by default (cleared on tab close) or `localStorage` if opted in |
| **Public Key Derivation** | Worker derives SPKI Base64 & PEM public keys directly from `ED25519_PRIVATE_KEY` via Web Crypto |

> [!CAUTION]
> **Keep these backed up in a password manager (never commit to Git):**
> - `ED25519_PRIVATE_KEY` — Losing this prevents signing licenses for existing client public keys.
> - `ADMIN_TOKEN` — Rotate anytime via `cd worker && npx wrangler secret put ADMIN_TOKEN`.

---

## 🚀 Deployment & Operations

### 1. Generate Ed25519 Keys & Admin Token
```bash
node scripts/generate-keys.mjs
```

### 2. Provision D1 & Deploy Worker
```bash
cd worker
npm install

# Create D1 database & set database_id in worker/wrangler.toml
npx wrangler d1 create dvx-clm-db

# Apply remote D1 schema migrations
npm run db:migrate:remote

# Store Worker secrets
npx wrangler secret put ED25519_PRIVATE_KEY
npx wrangler secret put ADMIN_TOKEN

# Deploy Worker
npm run deploy
```

### 3. Local Development
```bash
# Terminal 1 — Worker + Local D1
cd worker
cp .dev.vars.example .dev.vars   # Paste generated ED25519_PRIVATE_KEY & ADMIN_TOKEN
npm run db:migrate:local
npm run dev

# Terminal 2 — Admin UI (http://localhost:5173)
cd ui
npm install
npm run dev
```

### 4. Tests & Typechecks
```bash
# Worker contract, crypto, and CORS unit tests + TypeScript check
cd worker && npm run typecheck && npm test

# Admin UI TypeScript check + Vite production build
cd ui && npm run build
```

### 5. Database Backup (Recommended)
```bash
cd worker && npx wrangler d1 export dvx-clm-db --remote --output=../dvx-clm-backup.sql
```

---

## 📁 Repository Structure

```text
dvx-clm/
├── .github/workflows/
│   ├── deploy-ui.yml          # Auto-deploys ui/ to GitHub Pages on push to main
│   └── deploy-worker.yml      # Manual Worker test + deploy via Cloudflare Wrangler
├── scripts/
│   └── generate-keys.mjs      # Zero-dependency Ed25519 keypair & ADMIN_TOKEN generator
├── worker/
│   ├── migrations/
│   │   └── 0001_init.sql      # D1 schema (licenses & license_events tables)
│   ├── src/
│   │   ├── contract.ts        # Plans, Device ID validation, payload serializer, bundle builder
│   │   ├── cors.ts            # Configurable ALLOWED_ORIGIN CORS handler
│   │   ├── crypto.ts          # Web Crypto Ed25519 sign/verify & SPKI derivation
│   │   ├── index.ts           # Worker router & D1 handlers
│   │   └── types.ts           # TypeScript interfaces
│   ├── test/
│   │   └── contract-and-crypto.test.ts
│   └── wrangler.toml
├── ui/
│   ├── src/
│   │   ├── api.ts             # Typed REST client + token storage
│   │   ├── App.tsx            # Login, Dashboard, Issue/Renew/Verify/Public Key modals
│   │   ├── styles.css         # Dark-mode UI styling
│   │   └── types.ts
│   └── vite.config.ts
└── README.md
```

---

## ©️ License & Ownership

**Copyright © 2026 DevOpsVaultX (Sachin Thokal). All Rights Reserved.**

This repository and all source code, designs, and documentation contained herein are **Proprietary and Confidential** — see [LICENSE](LICENSE).  
No permission is granted to copy, modify, fork, redistribute, sublicense, or use this software for any personal or commercial purpose without explicit written authorization from the copyright holder.

