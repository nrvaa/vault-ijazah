#!/usr/bin/env bash
# Terapkan supabase/migrations/*.sql yang belum pernah dijalankan, lalu berhenti.
# Dijalankan setelah auth & storage selesai membuat skema mereka (auth.users, storage.buckets).
set -euo pipefail

psql_db() { psql -v ON_ERROR_STOP=1 -X -q -h db -U postgres -d postgres "$@"; }

psql_db -c "create schema if not exists supabase_migrations;
            create table if not exists supabase_migrations.schema_migrations (
              version text primary key,
              applied_at timestamptz not null default now()
            );"

first_run=$(psql_db -tA -c "select count(*) = 0 from supabase_migrations.schema_migrations")

applied=0
for file in /migrations/*.sql; do
  version=$(basename "$file" .sql)
  done_already=$(psql_db -tA -c "select count(*) from supabase_migrations.schema_migrations where version = '$version'")
  if [ "$done_already" = "1" ]; then
    continue
  fi
  echo "[db-migrate] menerapkan $version"
  # Satu migrasi = satu transaksi: gagal di tengah tidak meninggalkan skema setengah jadi.
  psql_db --single-transaction -f "$file" \
    -c "insert into supabase_migrations.schema_migrations (version) values ('$version')"
  applied=$((applied + 1))
done

if [ "$first_run" = "t" ] && [ -f /seed.sql ]; then
  echo "[db-migrate] menjalankan seed.sql"
  psql_db -f /seed.sql
fi

# Aktifkan login role baca-saja Grafana (password dari .env.docker, tidak pernah dicetak).
if [ -n "${GRAFANA_DB_PASSWORD:-}" ]; then
  psql_db -v pw="$GRAFANA_DB_PASSWORD" <<'SQL'
alter role grafana_reader with login password :'pw';
SQL
  echo "[db-migrate] login grafana_reader diaktifkan"
fi

# Muat ulang cache skema PostgREST agar tabel baru langsung bisa di-query.
psql_db -c "notify pgrst, 'reload schema'"
echo "[db-migrate] selesai ($applied migrasi baru)"
