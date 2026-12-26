# Release Notes

## v1.1.0 — Security Hardening, UI Enhancements & CI/CD

### Backend (`backend/`)
- **Verification Hardening**: `POST /api/licenses/verify` now returns `400 Bad Request` on malformed `bundle` JSON and requires an `ACTIVE` database status for `valid: true`.
- **Concurrency & Stats**: Auto-generated `LIC-YYYY-NNNN` IDs retry on `UNIQUE` collisions; `/api/stats` uses `COALESCE` for empty-table safety.
- **Update Delivery Hardening**: Dynamic origin resolution for download URLs and app-ID scoping on update checks.
- **Strict CORS & Error Handling**: Untrusted `Origin` headers no longer receive fallback `Access-Control-Allow-Origin` headers, and unhandled `500` errors are sanitized.
- **Route Integration Tests**: Added `backend/test/api-routes.test.ts` (14/14 tests passing).

### Frontend (`frontend/`)
- **Search Debounce & Stats Separation**: 300ms debounce on search input; `/api/stats` is no longer re-fetched on every keystroke.
- **Pagination**: Added `Previous` / `Next` pagination controls (`50` items per page).
- **UX Improvements**: Immediate audit trail loading after Issue/Renew and graceful clipboard error handling.

### Tooling & CI/CD
- **Project Layout**: Renamed `worker/` → `backend/` and `ui/` → `frontend/`.
- **Local Runner**: Added `scripts/devopsvaultx-clm.py` with `--sync` (read-only Live D1 → Local D1 snapshot).
- **CI/CD**: Added `.github/workflows/ci.yml` for automated backend tests/typecheck and frontend build checks, plus `.github/workflows/release.yml` for automated GitHub Releases.
