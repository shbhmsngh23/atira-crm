#!/usr/bin/env bash
set -euo pipefail

: "${DB_HOST:?Set DB_HOST to the private AWS PostgreSQL endpoint}"
: "${DB_MASTER_PASSWORD:?Set DB_MASTER_PASSWORD in the secure task environment}"
: "${POSTGREST_DB_PASSWORD:?Set POSTGREST_DB_PASSWORD in the secure environment}"

export PGHOST="$DB_HOST"
export PGPORT="${DB_PORT:-5432}"
export PGDATABASE="${DB_NAME:-atira_crm}"
export PGUSER="${DB_USER:-postgres}"
export PGPASSWORD="$DB_MASTER_PASSWORD"
export PGSSLMODE="require"

psql -v ON_ERROR_STOP=1 -f database/aws-bootstrap.sql
for migration in supabase/migrations/*.sql; do
  echo "Applying ${migration}"
  psql -v ON_ERROR_STOP=1 -f "$migration"
done
