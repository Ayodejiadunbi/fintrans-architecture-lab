#!/usr/bin/env bash
# Disposable synthetic customer demo. Does not change host PostgreSQL settings.
set -euo pipefail
umask 077
repository="$(cd "$(dirname "$0")/../.." && pwd)"
state="${FINTRANS_DEMO_STATE_DIR:-$HOME/.fintrans-demo}"
container="${FINTRANS_DEMO_CONTAINER:-fintrans-customer-demo}"
port="${FINTRANS_DEMO_DB_PORT:-55432}"
database=fintrans_migration_007_replay_test
owner=ayodejiadunbi

if docker container inspect "$container" >/dev/null 2>&1 || [[ -e "$state/backend.env" ]]; then
    printf '%s\n' 'Demo state already exists. Use its run guide or choose a fresh container name and state directory.' >&2
    exit 1
fi
mkdir -p "$state"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
runtime_password="$(openssl rand -hex 32)"
jwt_secret="$(openssl rand -hex 32)"
factor_key="$(openssl rand -hex 32)"

# The existing 017–019 guards require this owner and a server-side TCP port of 5433.
docker run -d --name "$container" -e POSTGRES_PASSWORD -e "POSTGRES_USER=$owner" \
    -p "127.0.0.1:$port:5433" postgres:17 -p 5433 >/dev/null
for attempt in {1..60}; do
    if docker exec "$container" pg_isready -h 127.0.0.1 -p 5433 -U "$owner" >/dev/null 2>&1; then break; fi
    sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -p 5433 -U "$owner"
export PGPASSWORD="$POSTGRES_PASSWORD"
docker exec -e PGPASSWORD "$container" createdb -h 127.0.0.1 -p 5433 -U "$owner" "$database"

sql() {
    docker exec -i -e PGPASSWORD "$container" psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 5433 -U "$owner" -d "$database" "$@"
}
printf "CREATE ROLE fintrans_app LOGIN PASSWORD '%s';\n" "$runtime_password" | sql >/dev/null
sql < "$repository/monolithic/database/schema.sql" >/dev/null
sql >/dev/null <<'SQL'
GRANT SELECT, INSERT ON public.users, public.accounts, public.transactions, public.notifications TO fintrans_app;
GRANT UPDATE ON public.accounts, public.transactions TO fintrans_app;
GRANT UPDATE (is_read, read_at) ON public.notifications TO fintrans_app;
SQL
# The base manifest uses \ir to resolve the ledger migrations beside itself.
docker cp "$repository/monolithic/database/migrations" "$container:/tmp/fintrans-migrations"
sql -f /tmp/fintrans-migrations/apply_ledger_migrations.sql >/dev/null
for file in "$repository"/monolithic/database/migrations/00[89]_*.sql "$repository"/monolithic/database/migrations/0[1-5][0-9]_*.sql; do
    case "$(basename "$file")" in
        012_*)
            sql >/dev/null <<'SQL'
INSERT INTO public.users(full_name,email,password_hash,is_active)
VALUES ('Synthetic migration fixture','migration-fixture@example.invalid','unusable-demo-fixture-hash',FALSE);
SQL
            ;;
    esac
    printf 'Applying %s\n' "$(basename "$file")"
    sql < "$file" >/dev/null
done

{
    printf 'export DB_HOST=127.0.0.1 DB_PORT=%s DB_NAME=%s DB_USER=fintrans_app\n' "$port" "$database"
    printf 'export DB_PASSWORD=%s JWT_SECRET=%s AUTH_FACTOR_KEY=%s\n' "$runtime_password" "$jwt_secret" "$factor_key"
    printf '%s\n' 'export PORT=5001 API_BIND_HOST=127.0.0.1 AUTH_REQUIRE_MFA=true AUTH_REQUIRE_TRANSACTION_PIN=true'
} > "$state/backend.env"
printf 'Demo database ready. Backend environment file: %s\n' "$state/backend.env"
