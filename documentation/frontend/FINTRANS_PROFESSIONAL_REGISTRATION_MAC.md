# Mac review of professional onboarding

Import the incremental bundle into a new worktree from `9481dfc`. Preserve the existing review worktree. Apply migrations 050, 051 and 052 in order to an authorised **isolated demo** database after backing it up. For a new database, the bootstrap discovers the new migrations. The new application needs a stable registration key, and the demo requires Mailpit. Keep both generated credentials and captured messages out of Git.

For a previously verified 049 demo with the default container, apply the three migrations once from the new worktree:

```bash
for migration in monolithic/database/migrations/05[0-2]_*.sql; do
  docker exec -i fintrans-customer-demo psql -X -v ON_ERROR_STOP=1 \
    -p 5433 -U ayodejiadunbi -d fintrans_migration_007_replay_test < "$migration" || break
done
```

Review the output for all three commits before proceeding. Use your configured container and database names if they differ.

Start a local Mailpit container once:

```bash
docker run -d --name fintrans-registration-mailpit \
  -p 127.0.0.1:11025:1025 -p 127.0.0.1:18025:8025 axllent/mailpit:v1.27.8
```

If that container already exists, start it with `docker start fintrans-registration-mailpit`. Run the following from the repository root of the new review worktree. The stable secret file contains authentication material and stays outside Git.

```bash
umask 077
config="$HOME/.fintrans-demo/registration.env"
if [ ! -e "$config" ]; then
  printf 'export REGISTRATION_SECRET=%s\n' "$(openssl rand -hex 32)" > "$config"
fi
source "$config"
source "$HOME/.fintrans-demo/backend.env"
export REGISTRATION_MAILPIT_PORT=11025
export REGISTRATION_SIMULATED_MOBILE_MAILBOX=mobile-simulator@example.invalid
cd monolithic
npm ci
npm start
```

In a second terminal, change to the new worktree's `frontend` directory, run `npm ci` and start Vite with `FINTRANS_API_ORIGIN=http://127.0.0.1:5001 npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`.

Open `http://127.0.0.1:5173/` and use synthetic registration details and an `example.invalid` email. Read both test messages at `http://127.0.0.1:18025/`. Email messages are addressed to the synthetic registrant. The simulated mobile message goes to the separate simulator mailbox. The Mailpit interface is sensitive and should stay loopback-only. Complete MFA and the transaction PIN. A new customer remains pending for account-opening eligibility.

Use the existing [Mac runbook](FINTRANS_MAC_CUSTOMER_RUNBOOK.md) for backup, migration roles and baseline startup. The bootstrap uses no host configuration changes. Never apply this isolated setup to an existing customer database with real records.

The contact refinement adds no migration after 052. For acceptance choose GB +44 and submit the reserved 7700900123 to see the mobile field error. Then use the library example +44 7400 123456 in Mailpit simulation only. Demonstrate search, optionally add a separate unverified work/home number, and look up SW1A 1AA to see fictional address suggestions. Verify manual editing, both contact challenges, MFA/PIN and pending account-opening denial. [Expected results](FINTRANS_REGISTRATION_CONTACT_ACCEPTANCE.md)
