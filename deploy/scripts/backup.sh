#!/usr/bin/env bash
# Authenticated DB + storage pair. Requires Python 3.10+, OpenSSL and PostgreSQL tools.
# Keep writers quiescent during capture for an application-consistent filesystem snapshot.
set -euo pipefail
exec python3 -I -B "$(dirname -- "$0")/backup_pair.py" backup
