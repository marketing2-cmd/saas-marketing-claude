#!/usr/bin/env bash
# Testa a migração e as regras num Postgres local SEM Supabase (schema auth simulado).
# Uso: PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres ./run_local.sh
set -euo pipefail
cd "$(dirname "$0")"
DB=${DB:-cobranca_test}
P="psql -v ON_ERROR_STOP=1 -q"
$P -c "drop database if exists $DB" -c "create database $DB"
$P -d $DB -f 00_supabase_stub.sql
$P -d $DB -f ../migrations/20261221000001_schema.sql
for f in 01_*.sql 02_*.sql 03_*.sql; do
  echo "=== $f"
  psql -q -d $DB -f "$f"
done
