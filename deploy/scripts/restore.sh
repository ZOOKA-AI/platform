#!/usr/bin/env bash
# Usage: restore.sh <backup-dir> [target-database-url]
# Restore verified v2 pairs to an empty database and storage directory only.
# Provision the source roles first. Database owners, ACLs and RLS are mandatory.
set -euo pipefail
exec python3 -I -B "$(dirname -- "$0")/backup_pair.py" restore "$@"
