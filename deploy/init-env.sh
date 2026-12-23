#!/usr/bin/env bash
# Makes deploy/.env on the server, once: the site's name and new random secrets.
#   bash deploy/init-env.sh tasks.example.com
# The secrets are made here and are not shown. The file is never committed.
set -euo pipefail

domain="${1:-}"
if ! [[ "$domain" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]]; then
  echo "Usage: bash deploy/init-env.sh <domain>, for example tasks.example.com" >&2
  echo "Lower case, without https:// and without a path." >&2
  exit 1
fi

file="$(cd "$(dirname "$0")" && pwd)/.env"
if [ -e "$file" ]; then
  # A new database password would lock the app out of the database it has, and a
  # new AUTH_SECRET would sign everyone out.
  echo "$file already exists; nothing was changed." >&2
  exit 1
fi

umask 077
secret() { openssl rand -hex 32; }
{
  echo "# Made by deploy/init-env.sh. Keep a copy in a password manager."
  echo "DOMAIN=$domain"
  echo "POSTGRES_PASSWORD=$(secret)"
  echo "AUTH_SECRET=$(secret)"
  echo "APPROVAL_LINK_SECRET=$(secret)"
  echo "CRON_SECRET=$(secret)"
  echo "# Without this password the backups cannot be read by anyone, you included."
  echo "BACKUP_PASSWORD=$(secret)"
} > "$file"
echo "Made $file for https://$domain."
