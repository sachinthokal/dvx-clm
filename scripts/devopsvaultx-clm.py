#!/usr/bin/env python3
"""One-command local runner for DVX-CLM (Backend + Frontend)."""

from __future__ import annotations

import argparse
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIR = ROOT_DIR / "frontend"
DEV_VARS_FILE = BACKEND_DIR / ".dev.vars"
GENERATE_KEYS_SCRIPT = ROOT_DIR / "scripts" / "generate-keys.mjs"

NPM_CMD = "npm.cmd" if os.name == "nt" else "npm"


def run_step(cmd: list[str], cwd: Path) -> None:
    subprocess.run(cmd, cwd=cwd, check=True)


def ensure_dependencies() -> None:
    print("=== 1. Checking dependencies ===")
    if not (BACKEND_DIR / "node_modules").is_dir():
        print("Installing backend dependencies...")
        run_step([NPM_CMD, "install"], BACKEND_DIR)

    if not (FRONTEND_DIR / "node_modules").is_dir():
        print("Installing frontend dependencies...")
        run_step([NPM_CMD, "install"], FRONTEND_DIR)


def ensure_dev_vars() -> str:
    print("=== 2. Checking backend/.dev.vars ===")
    if not DEV_VARS_FILE.is_file():
        print("Generating Ed25519 keypair & ADMIN_TOKEN...")
        result = subprocess.run(
            ["node", str(GENERATE_KEYS_SCRIPT)],
            cwd=ROOT_DIR,
            check=True,
            capture_output=True,
            text=True,
        )
        out = result.stdout
        priv_match = re.search(r"1\. ED25519_PRIVATE_KEY[^\n]*\n([^\n]+)", out)
        tok_match = re.search(r"2\. ADMIN_TOKEN[^\n]*\n([^\n]+)", out)
        if not priv_match or not tok_match:
            raise RuntimeError("Failed to parse output from scripts/generate-keys.mjs")

        DEV_VARS_FILE.write_text(
            f"ED25519_PRIVATE_KEY={priv_match.group(1).strip()}\n"
            f"ADMIN_TOKEN={tok_match.group(1).strip()}\n"
            "GITHUB_PAT=\n",
            encoding="utf-8",
        )
        print("Created backend/.dev.vars")

    for line in DEV_VARS_FILE.read_text(encoding="utf-8").splitlines():
        if line.startswith("ADMIN_TOKEN="):
            return line.split("=", 1)[1].strip()
    return ""


def apply_local_migrations() -> None:
    print("=== 3. Applying local D1 migrations ===")
    run_step([NPM_CMD, "run", "db:migrate:local"], BACKEND_DIR)


def sync_remote_to_local() -> None:
    """Read-only export from remote D1 and import into local D1 (never modifies remote)."""
    print("=== Syncing Live D1 -> Local D1 (read-only on remote) ===")
    temp_sql = BACKEND_DIR / "remote-data.sql"
    npx_cmd = "npx.cmd" if os.name == "nt" else "npx"
    try:
        run_step(
            [
                npx_cmd,
                "wrangler",
                "d1",
                "export",
                "dvx-clm-db",
                "--remote",
                "--no-schema",
                "--output",
                str(temp_sql),
            ],
            BACKEND_DIR,
        )
        run_step(
            [
                npx_cmd,
                "wrangler",
                "d1",
                "execute",
                "dvx-clm-db",
                "--local",
                "--command=DELETE FROM license_events; DELETE FROM licenses;",
            ],
            BACKEND_DIR,
        )
        run_step(
            [
                npx_cmd,
                "wrangler",
                "d1",
                "execute",
                "dvx-clm-db",
                "--local",
                f"--file={temp_sql}",
            ],
            BACKEND_DIR,
        )
        print("Local D1 synced with Live snapshot (Live DB untouched).")
    finally:
        if temp_sql.exists():
            temp_sql.unlink()


def main() -> int:
    parser = argparse.ArgumentParser(description="Run DVX-CLM locally.")
    parser.add_argument(
        "--sync",
        action="store_true",
        help="Copy Live D1 data into Local D1 (read-only on Live) before starting.",
    )
    args = parser.parse_args()

    ensure_dependencies()
    admin_token = ensure_dev_vars()
    apply_local_migrations()
    if args.sync:
        sync_remote_to_local()

    print("=== 4. Starting Backend (8787) & Frontend (5173) ===")
    backend_proc = subprocess.Popen([NPM_CMD, "run", "dev"], cwd=BACKEND_DIR)
    frontend_proc: subprocess.Popen[bytes] | None = None

    def shutdown(*_args: object) -> None:
        print("\nStopping local servers...")
        for proc in (frontend_proc, backend_proc):
            if proc and proc.poll() is None:
                proc.terminate()
        for proc in (frontend_proc, backend_proc):
            if proc and proc.poll() is None:
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    try:
        time.sleep(2)
        print()
        print("==========================================")
        print(" Frontend   : http://localhost:5173")
        print(" Backend    : http://localhost:8787")
        print(f" ADMIN_TOKEN: {admin_token}")
        print("==========================================")
        print()

        frontend_proc = subprocess.Popen([NPM_CMD, "run", "dev"], cwd=FRONTEND_DIR)
        return frontend_proc.wait()
    finally:
        shutdown()


if __name__ == "__main__":
    sys.exit(main())
