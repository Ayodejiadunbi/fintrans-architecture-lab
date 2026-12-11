# Run the FinTrans Global customer app on macOS

## Prerequisites

Use the reviewed Day 10 checkout, Git, Node.js 22.12 or later on the Node 22 LTS line with npm, Docker Desktop running Linux containers, OpenSSL, and an authenticator app that supports TOTP. The demo uses the architecture-native PostgreSQL 17 container. Reserve local ports 55432 for PostgreSQL, 5001 for the API and 5173 for Vite. These services bind locally for this workflow. Use synthetic identities and accounts.

## Create the isolated database once

From the repository root:

```bash
bash monolithic/scripts/bootstrap-mac-demo.sh
```

The helper starts a **new disposable container** named `fintrans-customer-demo`; it never attaches to an existing database or edits the host PostgreSQL configuration. The new container starts PostgreSQL on internal port 5433 because the unmodified migrations 018–019 check the server-side TCP port. The migration owner name is fixed by migrations 017–019. Host access is via loopback port 55432. The script refuses to reuse a container or environment file. Use a fresh container name, state directory and host port through `FINTRANS_DEMO_CONTAINER`, `FINTRANS_DEMO_STATE_DIR` and `FINTRANS_DEMO_DB_PORT` if a previous local run needs preserving.

The sequence is base `schema.sql`, baseline runtime grants, the ledger manifest `apply_ledger_migrations.sql` (001 family through 007), then 008–048 in numeric order (including 020). A disabled synthetic user is inserted immediately before 012 to satisfy that migration's profile prerequisite. The generated runtime environment is stored outside Git in `~/.fintrans-demo/backend.env` with owner-only permissions. The application connects as `fintrans_app`, never as the migration owner. Treat this as an academic dry-run database with default-deny regulatory policies. A seeded eligible demo needs a deliberately scoped synthetic country/service policy, customer review fixture, and, for payments, specific merchant/corridor/rates and trusted simulator-provider credentials. The screenshots used a separate seeded environment with those fixtures.

## Start the backend and frontend

In terminal one, from the repository root:

```bash
cd monolithic
npm ci
source "$HOME/.fintrans-demo/backend.env"
npm start
```

Check `http://127.0.0.1:5001/api/health`. To start an existing stopped demo container, use `docker start fintrans-customer-demo` before running the API.

In terminal two, from the repository root:

```bash
cd frontend
npm ci
FINTRANS_API_ORIGIN=http://127.0.0.1:5001 npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173/**. Vite forwards same-origin `/api` requests to port 5001. Use the signed-out view immediately. To create a synthetic account using the API without keeping a password in shell history:

```bash
node --input-type=module <<'JS'
import { randomUUID } from 'node:crypto';
const credentials = { email: 'demo-' + randomUUID() + '@example.invalid', password: randomUUID() };
const response = await fetch('http://127.0.0.1:5001/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...credentials, full_name: 'Synthetic Demo Customer' })
});
if (response.status !== 201) throw new Error('Synthetic registration failed: HTTP ' + response.status);
console.log('Copy to your local password manager. Keep these synthetic credentials out of screenshots and Git.');
console.log(credentials);
JS
```

Sign in with the generated credentials, enrol a TOTP authenticator, and configure the transaction PIN in Security Centre. Use a fresh authenticator code when prompted. If an action requires unavailable simulated permissions or liquidity, the demo rejects it. No production financial policy, external integration, interest posting or monthly close scheduler is enabled.

The database replay and API startup were rehearsed on Linux with the same Docker image and script. macOS itself has not been used for verification.
