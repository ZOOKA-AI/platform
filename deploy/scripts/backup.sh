#!/usr/bin/env bash
# Back up the database and the storage volume into one dated, ENCRYPTED directory.
#
# Design notes, because backups are where good intentions go wrong:
#   * custom format (-Fc) restores selectively and compresses; a plain SQL dump does not.
#   * database and files share one timestamp, or a restore pairs yesterday's rows with
#     today's files.
#   * both artifacts are encrypted with AES-256-CBC (PBKDF2-SHA256, 200k iterations) using
#     BACKUP_ENCRYPTION_KEY; a missing key fails closed rather than writing plaintext.
#   * the script verifies what it wrote by decrypting and listing the dump's table of
#     contents, because an unreadable backup is worse than no backup.
set -euo pipefail

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_DIR="${BACKUP_DIR:-./backups}/$STAMP"
DATABASE_URL="${DATABASE_URL:?DATABASE_URL is required}"
STORAGE_DIR="${STORAGE_LOCAL_DIR:-/data/storage}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:?set BACKUP_ENCRYPTION_KEY (openssl rand -base64 32)}"

command -v openssl >/dev/null || { echo "openssl is required for encrypted backups" >&2; exit 1; }
mkdir -p "$OUT_DIR"
chmod 700 "$OUT_DIR"
TMP="$(mktemp -d)"
chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT

encrypt() {
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -salt \
    -pass env:BACKUP_ENCRYPTION_KEY "$@"
}
decrypt() {
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
    -pass env:BACKUP_ENCRYPTION_KEY "$@"
}

echo "→ database (encrypted)"
pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$TMP/database.dump"
encrypt -in "$TMP/database.dump" -out "$OUT_DIR/database.dump.enc"
rm -f "$TMP/database.dump"

echo "→ storage (encrypted)"
if docker compose ps --status running --services 2>/dev/null | grep -q '^web$'; then
  # Read the volume through a container so the host does not need to know its path.
  docker compose exec -T web tar -czf - -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")" \
    | encrypt -out "$OUT_DIR/storage.tar.gz.enc"
else
  tar -czf - -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")" \
    | encrypt -out "$OUT_DIR/storage.tar.gz.enc"
fi

echo "→ verify"
decrypt -in "$OUT_DIR/database.dump.enc" -out "$TMP/verify.dump"
pg_restore --list "$TMP/verify.dump" > "$TMP/toc.txt"
TABLE_COUNT="$(grep -c 'TABLE DATA' "$TMP/toc.txt" || true)"
decrypt -in "$OUT_DIR/storage.tar.gz.enc" | tar -tzf - > /dev/null
if [ "$TABLE_COUNT" -lt 1 ]; then
  echo "backup verification failed: no table data in the dump" >&2
  exit 1
fi

cat > "$OUT_DIR/manifest.json" <<JSON
{"taken_at":"$STAMP","tables":$TABLE_COUNT,"database_dump":"database.dump.enc","storage_archive":"storage.tar.gz.enc","encryption":"aes-256-cbc-pbkdf2-sha256-iter200000"}
JSON

echo "→ retention (${RETENTION_DAYS}d)"
find "${BACKUP_DIR:-./backups}" -maxdepth 1 -type d -name '20*' -mtime "+$RETENTION_DAYS" -print -exec rm -rf {} + 2>/dev/null || true

echo "done: $OUT_DIR ($TABLE_COUNT tables, encrypted)"
