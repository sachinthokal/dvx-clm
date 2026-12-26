<div align="center">

<br />

# 🔐 DVX-CLM
### **DevOpsVaultX Central License Manager**

*Zero-cost, edge-native, hardware-bound software licensing authority powered by Ed25519 cryptography.*

<br />

[![Edge Runtime](https://img.shields.io/badge/Edge%20API-Cloudflare%20Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![Database](https://img.shields.io/badge/Storage-Cloudflare%20D1-F38020?style=for-the-badge&logo=sqlite&logoColor=white)](https://developers.cloudflare.com/d1/)
[![Frontend](https://img.shields.io/badge/Admin%20Portal-React%20%2B%20TypeScript-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Cryptography](https://img.shields.io/badge/Signing-Ed25519%20WebCrypto-10B981?style=for-the-badge&logo=letsencrypt&logoColor=white)](#security-architecture)
[![License](https://img.shields.io/badge/License-Proprietary-EF4444?style=for-the-badge)](#-license--ownership)

</div>

---

## ✨ Overview

**DVX-CLM** is a lightweight, self-hosted licensing platform built for desktop, POS, CLI, and on-premise applications. It issues cryptographically signed **Ed25519** licenses that client applications verify **100% offline** using an embedded public key, paired with a modern web dashboard for full license lifecycle management.

---

## 🚀 Key Capabilities

| Capability | Description |
| :--- | :--- |
| **Offline-First Verification** | Client apps validate licenses locally using an embedded Ed25519 public key — no internet required at runtime. |
| **Hardware Binding** | Binds licenses to unique client device fingerprints with optional wildcard support when explicitly authorized. |
| **Full Lifecycle Control** | Issue, renew, revoke, reactivate, and audit licenses from a fast, responsive Admin Portal. |
| **1-Click Activation Bundles** | Generates compact signed payloads and downloadable `.lic.json` bundles for frictionless customer onboarding. |
| **Immutable Audit Trail** | Tracks every issuance, renewal, revocation, and reactivation event with UTC timestamps. |
| **Zero Runtime Dependencies** | Edge backend built on pure TypeScript and native Web Crypto APIs for minimal latency and zero cold-start bloat. |

---

## 🏗 High-Level Architecture

```mermaid
flowchart LR
    Admin["Admin Portal\n(React + Vite)"] -->|HTTPS + Bearer Auth| Edge["Edge Licensing API\n(Cloudflare Workers)"]
    Edge -->|Ed25519 Signing| Crypto["Native Web Crypto"]
    Edge -->|Prepared Queries| DB[("Edge SQLite\n(Cloudflare D1)")]
    Client["Client Application"] -.->|100% Offline Verification\nEmbedded Public Key| Crypto
```

---

## 📦 Supported License Tiers

| Tier | Duration | Typical Use Case |
| :--- | :---: | :--- |
| `TRIAL_14D` | 14 Days | Product evaluation & onboarding |
| `SHORT_30D` | 30 Days | Short-term / monthly access |
| `ANNUAL_1Y` | 1 Year | Standard annual subscription |
| `BIENNIAL_2Y` | 2 Years | Multi-year deployment |
| `LONG_3Y` | 3 Years | Long-term enterprise agreement |

---

## 🔒 Security Architecture

- **Asymmetric Ed25519 Signatures**: Private signing keys live exclusively in encrypted runtime secrets — never in source control.
- **Constant-Time Authentication**: Admin bearer tokens are validated using constant-time byte comparison to mitigate timing side-channels.
- **Strict Origin Isolation**: Configurable CORS allowlist restricts browser access to authorized portal origins only.
- **Ephemeral Client Sessions**: Admin credentials default to `sessionStorage` and are cleared automatically when the browser tab closes.

---

## 🛠 Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend (`backend/`)** | Cloudflare Workers, TypeScript, Web Crypto API (`Ed25519` / `HMAC-SHA256`) |
| **Database** | Cloudflare D1 (Distributed Edge SQLite) |
| **Frontend (`frontend/`)** | React 19, TypeScript, Vite |
| **Automation** | GitHub Actions CI/CD |

---

## ©️ License & Ownership

**Copyright © 2026 DevOpsVaultX (Sachin Thokal). All Rights Reserved.**

This repository and all source code, designs, and documentation contained herein are **Proprietary and Confidential** — see [LICENSE](LICENSE).  
No permission is granted to copy, modify, fork, redistribute, sublicense, or use this software for any personal or commercial purpose without explicit written authorization from the copyright holder.
