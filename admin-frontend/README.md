# FinTrans Global Administration Portal

This application is separate from the eight customer applications. See the [API contract and matrix](../documentation/api/administration-portal.md) and [architecture decision](../documentation/architecture/decisions/ADR-008-administration-boundary.md).

## Run against a local synthetic demo

Use the backend demo and backup procedure in [the existing Mac runbook](../documentation/frontend/FINTRANS_MAC_CUSTOMER_RUNBOOK.md). Apply 054 and 055 as the migration owner if the isolated database is currently through 053. Initialise a separate SCRAM login with an independently generated password and grant it membership in `fintrans_staff_runtime`. The database owner must install this group. The login needs CONNECT and must have no administrative attributes or membership in `fintrans_app`.

Configure the backend with `STAFF_DB_USER`, `STAFF_DB_PASSWORD` and a separately generated 32-byte hex `STAFF_FACTOR_KEY`. Keep these in a private environment file. Reuse the existing staff factor key for any identities already created. The customer database host, port and name also identify the database containing the administrative schema.

For an isolated fixture, set `NODE_ENV=test`, `FINTRANS_PROVISION_SYNTHETIC_STAFF=true`, and inject the disposable schema owner's `TEST_ADMIN_DB_USER` and `TEST_ADMIN_DB_PASSWORD` for provisioning only. The script requires a pre-approved isolated database name, loopback and a synthetic `example.invalid` identity. From the repo root in Bash:

```bash
umask 077
read -rs -p 'Synthetic staff password: ' demo_staff_password
printf '\n'
printf '%s\n' "$demo_staff_password" |
  node monolithic/scripts/provision-synthetic-staff.mjs \
  executive-demo@example.invalid executive 'Synthetic Executive' \
  > "$HOME/.fintrans-demo/staff-factor.txt"
unset demo_staff_password
```

Import the private factor into a local authenticator as a time-based secret. Never capture the file or login fields in evidence. Provision separate `security` and `approver` identities to review the suspension workflow. Start the backend using its restricted runtime environment without provisioning credentials.

```bash
cd admin-frontend
npm ci
FINTRANS_ADMIN_API_ORIGIN=http://127.0.0.1:5001 npm run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

Open http://127.0.0.1:5174/. The portal keeps the staff bearer only in memory, so refreshing or opening a new tab requires staff sign-in. Store no credentials in the checkout.
