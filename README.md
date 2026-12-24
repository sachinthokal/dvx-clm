# DVX-CLM — DevOpsVaultX Central License Manager

A 100% free, independent, self-hosted **Central License Manager** built on **Cloudflare Workers + Cloudflare D1** (backend) and **React + TypeScript + Vite** on **GitHub Pages** (Admin Portal).

## Architecture

- **`worker/`**: Cloudflare Worker (TypeScript, zero runtime dependencies) using Web Crypto **Ed25519** signing and **Cloudflare D1** (SQLite) for license storage and audit events.
- **`ui/`**: Single-page Admin Portal (React + TypeScript + Vite) deployed to **GitHub Pages**.
- **`scripts/generate-keys.mjs`**: Zero-dependency Node.js script to generate an Ed25519 keypair (`PKCS8` Base64 private key + `SPKI` Base64/PEM public key) and a random `ADMIN_TOKEN`.
- **`.github/workflows/`**: GitHub Actions workflows for automatic GitHub Pages deployment (`deploy-ui.yml`) and optional manual Worker deployment (`deploy-worker.yml`).

### Security Model (Zero Secrets in Git)
- `ED25519_PRIVATE_KEY` (PKCS8 Base64) and `ADMIN_TOKEN` are **never** committed to Git. They live exclusively in Cloudflare Worker Secrets (`wrangler secret put`).
- CORS is restricted via `ALLOWED_ORIGIN` in `worker/wrangler.toml` (comma-separated origins, e.g., your GitHub Pages origin + `http://localhost:5173`).
- The Admin UI authenticates using `Authorization: Bearer <ADMIN_TOKEN>` entered at login and stored only in browser `sessionStorage` (or `localStorage` if opted in).

---

## Universal License Contract

### Device ID Format
- Standard hardware-bound format: `DVXCLM-XXX-XXXX` (e.g. `DVXCLM-A1B-2C3D`, derived on client apps from SHA-256 of Motherboard UUID).
- Wildcard `*` is rejected by default unless explicitly enabled per request.

### Supported Plans
| Plan ID | Duration |
| --- | --- |
| `TRIAL_14D` | 14 Days |
| `SHORT_30D` | 30 Days |
| `ANNUAL_1Y` | 365 Days (1 Year) |
| `BIENNIAL_2Y` | 730 Days (2 Years) |
| `LONG_3Y` | 1095 Days (3 Years) |

### Compact `payload` + `sig` & Combined Bundle
- **`payload`** (minified JSON string with exact key order):
  ```json
  {"lid":"LIC-2026-0001","app":"retail-pos","dev":"DVXCLM-A1B-2C3D","plan":"ANNUAL_1Y","exp":"2027-12-25T00:00:00Z","cust":"Om Sai Brand Home","iat":"2026-12-25T00:00:00Z"}
  ```
- **`sig`**: Base64-encoded Ed25519 signature of the exact UTF-8 bytes of `payload`.
- **Combined Bundle**: `{"payload":"...","sig":"..."}` returned alongside `payload` and `sig` for 1-paste activation.

---

## Quick Start & Deployment

### 1. Generate Ed25519 Keys & Admin Token
```bash
node scripts/generate-keys.mjs
```
Save the printed `ED25519_PRIVATE_KEY` and `ADMIN_TOKEN` securely (never commit them). Embed the printed **SPKI Base64 / PEM Public Key** in your client apps for offline verification (or fetch it anytime from `GET /api/public-key`).

### 2. Provision Cloudflare D1 & Deploy Worker
```bash
cd worker
npm install

# Create D1 database and copy the returned database_id into worker/wrangler.toml
npx wrangler d1 create dvx-clm-db

# Apply D1 schema migration
npm run db:migrate:remote

# Set Worker Secrets
npx wrangler secret put ED25519_PRIVATE_KEY
npx wrangler secret put ADMIN_TOKEN

# Update ALLOWED_ORIGIN in worker/wrangler.toml with your GitHub Pages URL, then deploy:
npm run deploy
```

### 3. Deploy Admin UI to GitHub Pages
1. Push this repository to GitHub on `main`.
2. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions**.
3. *(Optional)* In **Settings → Secrets and variables → Actions → Variables**, add `VITE_API_BASE_URL` with your deployed Worker URL (you can also enter/change the Worker URL directly on the Login screen).

### 4. Local Development
```bash
# Terminal 1: Worker + local D1
cd worker
cp .dev.vars.example .dev.vars   # paste your generated keys
npm run db:migrate:local
npm run dev

# Terminal 2: Admin UI
cd ui
npm install
npm run dev
```
