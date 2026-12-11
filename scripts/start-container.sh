#!/bin/sh
set -eu

if [ -z "${DATABASE_URL:-}" ]; then
  : "${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in the Portainer stack}"
  DATABASE_URL=$(node -e '
    const password = encodeURIComponent(process.env.POSTGRES_PASSWORD);
    process.stdout.write("postgresql://opendashboards:" + password + "@postgres:5432/opendashboards");
  ')
  export DATABASE_URL
fi

node scripts/db-migrate.mjs
if [ "${MANAGED_REPORTING:-0}" = 1 ]; then
  node scripts/init-reporting.mjs
fi
exec node node_modules/next/dist/bin/next start --hostname 0.0.0.0
