#!/usr/bin/env bash
# Saves the whole database to a file you can keep. The free database has no backups of its own, so run this weekly.
#   DATABASE_URL='postgres://...neon.tech/...?sslmode=require' ./scripts/backup.sh [folder]
# Needs `pg_dump` (macOS: brew install libpq, or the Postgres app). To restore: psql "$NEW_URL" < backup.sql
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL to the Neon connection string}"
dir="${1:-backups}"
mkdir -p "$dir"
file="$dir/attendance-$(date +%Y-%m-%d-%H%M).sql"
pg_dump --no-owner --no-privileges "$DATABASE_URL" > "$file"
echo "Saved $file ($(du -h "$file" | cut -f1))"
# Keep the newest 12 backups.
ls -1t "$dir"/attendance-*.sql | tail -n +13 | xargs -I{} rm -- {} 2>/dev/null || true
