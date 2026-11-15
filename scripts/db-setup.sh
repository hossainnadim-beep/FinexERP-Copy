#!/usr/bin/env bash
# One-time local database setup.
#  - finexerp_app : the role the web app connects as. It is NOT a superuser and
#    has no BYPASSRLS, so Postgres Row-Level Security really applies to it.
#  - migrations run as your own (owner) Postgres user.
# Usage: scripts/db-setup.sh   (writes .env if it does not exist)
set -euo pipefail
cd "$(dirname "$0")/.."

OWNER="${PGUSER:-$(whoami)}"
HOST="${PGHOST:-localhost}"
PORT="${PGPORT:-5432}"

if [ -f .env ] && grep -q '^APP_DB_PASSWORD=' .env; then
  APP_PW="$(grep '^APP_DB_PASSWORD=' .env | cut -d= -f2-)"
else
  APP_PW="$(openssl rand -hex 24)"
fi

psql -v ON_ERROR_STOP=1 -q -d postgres <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'finexerp_app') THEN
    CREATE ROLE finexerp_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
END \$\$;
ALTER ROLE finexerp_app WITH LOGIN PASSWORD '${APP_PW}';
SQL

for DB in finexerp_dev finexerp_test; do
  if ! psql -Atq -d postgres -c "select 1 from pg_database where datname='${DB}'" | grep -q 1; then
    createdb "${DB}"
  fi
  psql -q -d "${DB}" -c "GRANT CONNECT ON DATABASE ${DB} TO finexerp_app;"
done

if [ ! -f .env ] || ! grep -q '^APP_DB_PASSWORD=' .env; then
  cat > .env <<ENV
# Local development settings. Never commit this file.
APP_DB_PASSWORD=${APP_PW}

# Runtime connection (the app): restricted role, Row-Level Security applies.
DATABASE_URL="postgresql://finexerp_app:${APP_PW}@${HOST}:${PORT}/finexerp_dev"
# Owner connection: used only by migrations and the seed script.
MIGRATE_DATABASE_URL="postgresql://${OWNER}@${HOST}:${PORT}/finexerp_dev"

# Test database (Vitest and Playwright)
TEST_DATABASE_URL="postgresql://finexerp_app:${APP_PW}@${HOST}:${PORT}/finexerp_test"
TEST_MIGRATE_DATABASE_URL="postgresql://${OWNER}@${HOST}:${PORT}/finexerp_test"
ENV
fi
echo "Database setup complete."
