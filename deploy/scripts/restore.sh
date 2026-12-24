#!/usr/bin/env bash
# Restore an ENCRYPTED backup directory produced by backup.sh into an EMPTY database.
#
# It refuses to run against a database that already has tables unless FORCE=1 is set.
# Restoring on top of live data is how a "quick check" becomes an incident.
# A missing BACKUP_ENCRYPTION_KEY fails closed; legacy plaintext backups are accepted only
# with ALLOW_UNENCRYPTED_RESTORE=1. Set RESTORE_PRESERVE_OWNERSHIP=1 (as a superuser) to
# keep ownership and ACLs instead of --no-owner --no-privileges.
set -euo pipefail

SRC="${1:?usage: restore.sh <backup-dir> [target-database-url]}"
TARGET="${2:-${DATABASE_URL:?DATABASE_URL or an explicit target is required}}"
STORAGE_DIR="${STORAGE_LOCAL_DIR:-/data/storage}"
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:?set BACKUP_ENCRYPTION_KEY used when the backup was taken}"
ALLOW_UNENCRYPTED="${ALLOW_UNENCRYPTED_RESTORE:-0}"

if [ -f "$SRC/database.dump.enc" ]; then
  ENCRYPTED=1
elif [ "$ALLOW_UNENCRYPTED" = "1" ] && [ -f "$SRC/database.dump" ]; then
  ENCRYPTED=0
  echo "warning: restoring legacy UNENCRYPTED backup (ALLOW_UNENCRYPTED_RESTORE=1)" >&2
else
  echo "missing $SRC/database.dump.enc (set ALLOW_UNENCRYPTED_RESTORE=1 only for legacy plaintext backups)" >&2
  exit 1
fi

EXISTING="$(psql "$TARGET" -tAc "select count(*) from information_schema.tables where table_schema='public'")"
if [ "${FORCE:-0}" != "1" ] && [ "$EXISTING" != "0" ]; then
  echo "refusing: target already has $EXISTING tables (set FORCE=1 to override)" >&2
  exit 1
fi

TMP="$(mktemp -d)"
chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT
decrypt() {
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
    -pass env:BACKUP_ENCRYPTION_KEY "$@"
}

if [ "$ENCRYPTED" = "1" ]; then
  decrypt -in "$SRC/database.dump.enc" -out "$TMP/database.dump"
else
  cp "$SRC/database.dump" "$TMP/database.dump"
fi

RESTORE_FLAGS=(--no-owner --no-privileges)
TAR_FLAGS=()
if [ "${RESTORE_PRESERVE_OWNERSHIP:-0}" = "1" ]; then
  RESTORE_FLAGS=()
  TAR_FLAGS=(--same-owner)
fi

echo "→ restoring database into an otherwise empty schema"
pg_restore --dbname="$TARGET" "${RESTORE_FLAGS[@]}" --exit-on-error "$TMP/database.dump"

echo "→ restoring files"
if [ "$ENCRYPTED" = "1" ] && [ -f "$SRC/storage.tar.gz.enc" ]; then
  decrypt -in "$SRC/storage.tar.gz.enc" -out "$TMP/storage.tar.gz"
  tar -xzf "$TMP/storage.tar.gz" "${TAR_FLAGS[@]}" -C "$(dirname "$STORAGE_DIR")"
elif [ "$ENCRYPTED" = "0" ] && [ -f "$SRC/storage.tar.gz" ]; then
  tar -xzf "$SRC/storage.tar.gz" "${TAR_FLAGS[@]}" -C "$(dirname "$STORAGE_DIR")"
fi

echo "→ verifying"
psql "$TARGET" -tAc "select count(*) from information_schema.tables where table_schema='public'" | sed 's/^/tables: /'
psql "$TARGET" -tAc 'select count(*) from "User"' | sed 's/^/users: /' || true
echo "restore complete"
