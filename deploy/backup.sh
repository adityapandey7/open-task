#!/usr/bin/env bash
# Daily backups of the database and the uploaded files, kept for 30 days and
# encrypted before they leave the server (E11 S95). Runs in the "backup" service
# of deploy/compose.yml; see deploy/README.md, part 7.
#   backup schedule      the service: one backup a day, for ever
#   backup run           one backup now
#   backup list          the backups there are
#   backup drill [id]    restores into a throwaway database here, and checks it
#   backup restore [id]  restores into the real, empty database
set -euo pipefail

KEEP=30d
# 02:30 in India, when few people work.
readonly DAILY_AT_UTC_HOUR=21
readonly DAY=86400
readonly CHECK_EVERY=3600
# Backups are found by this name. A container's own name changes with each update.
readonly HOST=open-task
readonly WORK=/backup
readonly DUMP=$WORK/database.dump
readonly FILES=/data/files
# Its age says when the last backup succeeded; "healthy" reads it.
readonly LAST_SUCCESS=$WORK/last-success

say() { echo "$(date -u +%FT%TZ) $*"; }
fail() { say "FAILED: $*" >&2; exit 1; }

configured() { [ -n "${RESTIC_REPOSITORY:-}" ] && [ -n "${RESTIC_PASSWORD:-}" ]; }
require_configured() {
  configured || fail "BACKUP_REPOSITORY and BACKUP_PASSWORD are not both set (deploy/README.md, part 7)."
}

sql() { psql -X -v ON_ERROR_STOP=1 -qtA "$@"; }

# Seconds since 1970 of the newest backup, or 0 when there is none.
last_backup() {
  local found code=0 newest=0 time at
  found=$(restic snapshots --no-lock --json --host "$HOST" --latest 1) || code=$?
  # 10: there is no repository yet. Anything else is a real problem.
  if [ "$code" = 10 ]; then echo 0; return; fi
  [ "$code" = 0 ] || return "$code"
  while read -r time; do
    at=$(date -d "$time" +%s)
    if [ "$at" -gt "$newest" ]; then newest=$at; fi
  done < <(grep -oE '"time":"[^"]+"' <<<"$found" | cut -d'"' -f4)
  echo "$newest"
}

run() {
  require_configured
  # A manual run and the daily one would write the same dump.
  exec 9>"$WORK/lock"
  flock 9

  # A new server that is still waiting for "restore" must not add an empty backup,
  # which would then be the newest one.
  if [ "$(sql -c "SELECT to_regclass('public.users') IS NOT NULL")" != t ] ||
    [ "$(sql -c 'SELECT EXISTS (SELECT 1 FROM users)')" != t ]; then
    say "No backup made: the database has no users yet."
    return
  fi

  local code=0
  restic cat config >/dev/null || code=$?
  if [ "$code" = 10 ]; then
    restic init
  elif [ "$code" != 0 ]; then
    fail "the backup storage cannot be opened (restic code $code)."
  fi
  # Only removes locks whose backup was cut off.
  restic unlock --quiet

  trap 'rm -f "$DUMP"' EXIT
  # Not compressed: restic compresses, and then stores only what changed.
  # Before the files, so that every file the database names is there: the app
  # stores a file first and its record second.
  pg_dump --format=custom --compress=none --file="$DUMP"
  restic backup --quiet --host "$HOST" --exclude '*.part' "$DUMP" "$FILES"
  rm -f "$DUMP"

  # Counted from the newest backup, so if backups ever stop, the old ones stay.
  restic forget --quiet --host "$HOST" --group-by host --keep-within "$KEEP" --prune --retry-lock 10m
  restic check --quiet --retry-lock 10m
  touch "$LAST_SUCCESS"
  say "Backup made and checked; those older than $KEEP were removed."
}

schedule() {
  # A stop ends what is running, also a backup: restic then takes its lock away,
  # and the next start makes the backup again.
  trap 'trap "" TERM; kill -TERM -1 2>/dev/null; wait; exit 0' TERM INT
  local last now due failed=
  while true; do
    if ! configured; then
      say "NO BACKUPS ARE MADE: set them up with deploy/README.md, part 7." >&2
      in_background sleep "$DAY"
      continue
    fi
    if in_background last_backup >"$WORK/newest"; then
      last=$(<"$WORK/newest")
      now=$(date +%s)
      # The latest time that a backup should have been made.
      due=$(((now - DAILY_AT_UTC_HOUR * 3600) / DAY * DAY + DAILY_AT_UTC_HOUR * 3600))
      if [ "$last" -lt "$due" ]; then
        # As a command of its own: "set -e" does not work inside an "if".
        if in_background "$0" run; then failed=; else
          failed=1
          say "FAILED: today's backup is not complete." >&2
        fi
      elif [ -z "$failed" ]; then
        touch -d "@$last" "$LAST_SUCCESS"
      fi
    else
      say "FAILED: the backup storage cannot be reached. Trying again in an hour." >&2
    fi
    in_background sleep "$CHECK_EVERY"
  done
}

# Bash acts on a stop only while it waits for something in the background.
in_background() {
  "$@" &
  wait $!
}

# Within the last 27 hours: a day, and time for a late or repeated one.
healthy() { [ -n "$(find "$LAST_SUCCESS" -mmin -1620 2>/dev/null)" ]; }

list() {
  require_configured
  restic snapshots --no-lock --host "$HOST"
}

# Puts the dump of backup $1 in folder $2.
fetch_dump() {
  restic restore --quiet --host "$HOST" "$1:$WORK" --target "$2" --include /database.dump
  [ -s "$2/database.dump" ] || fail "backup $1 has no database in it."
}
fetch_files() { restic restore --quiet --host "$HOST" "$1:$FILES" --target "$2"; }
load_dump() {
  pg_restore --no-owner --exit-on-error --single-transaction --dbname "$PGDATABASE" "$1/database.dump"
}

readonly DELETIONS=workspace_deletions
# What the newest backup knows about deleted workspaces (E11 S145), in folder $1.
# An older one would bring them back; with this the app deletes them again.
fetch_deletions() {
  mkdir "$1/newest"
  fetch_dump latest "$1/newest"
  pg_restore --data-only --table "$DELETIONS" --file "$1/deletions.sql" "$1/newest/database.dump"
}
load_deletions() {
  # A backup from before there were deletions has no place for the list.
  if [ "$(sql -c "SELECT to_regclass('public.$DELETIONS') IS NOT NULL")" != t ]; then
    [ "$(sed -n '/^COPY /,/^\\\.$/p' "$1/deletions.sql" | wc -l)" -gt 2 ] || return 0
    say "This backup is too old for the list of deleted workspaces. Delete them by hand:" >&2
    cat "$1/deletions.sql" >&2
    return 0
  fi
  # All of it, so that a deletion that was cancelled since then is not carried out.
  { echo "DELETE FROM public.$DELETIONS;"; cat "$1/deletions.sql"; } | sql --single-transaction >/dev/null
}

# Compares every file that the database names with the files in folder $1. Any
# table with a storage_key counts, so a new one is not forgotten.
check_restored() {
  local folder=$1 table key size count=0 wrong=0
  while IFS='|' read -r table key size; do
    count=$((count + 1))
    if [ ! -f "$folder/$key" ]; then
      say "Missing file: $key ($table)" >&2
      wrong=$((wrong + 1))
    elif [ -n "$size" ] && [ "$(stat -c %s "$folder/$key")" != "$size" ]; then
      say "Wrong size: $key ($table)" >&2
      wrong=$((wrong + 1))
    fi
  done < <(
    sql -c "SELECT format('SELECT %L, storage_key, size FROM %I WHERE storage_key IS NOT NULL;', table_name, table_name)
      FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'storage_key'" | sql
  )
  say "Restored: $(sql -c 'SELECT count(*) FROM workspaces') workspaces, $(sql -c 'SELECT count(*) FROM users') users, $(sql -c 'SELECT count(*) FROM tasks') tasks; $((count - wrong)) of $count files are there with the right size."
  [ "$wrong" = 0 ] || fail "$wrong files are missing or wrong."
}

# Never touches the real database: PG* point to a new one inside this container.
drill() {
  require_configured
  local id=${1:-latest}
  # Not local: the trap runs after this function has ended.
  folder=$(mktemp -d)
  trap 'gosu postgres pg_ctl -D "$folder/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$folder"' EXIT
  mkdir "$folder/db" "$folder/files"
  chown postgres "$folder" "$folder/db"
  fetch_dump "$id" "$folder"
  fetch_files "$id" "$folder/files"

  unset PGPASSWORD
  export PGHOST=$folder PGUSER=postgres PGDATABASE=drill
  gosu postgres initdb -D "$folder/db" >/dev/null
  gosu postgres pg_ctl -D "$folder/db" -w -l "$folder/db/log" \
    -o "-c listen_addresses='' -k $folder" start >/dev/null
  createdb drill
  load_dump "$folder"
  check_restored "$folder/files"
  say "The drill passed. Nothing on the server was changed."
}

restore() {
  require_configured
  local id=${1:-latest}
  folder=$(mktemp -d)
  trap 'rm -rf "$folder"' EXIT
  [ "$(sql -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" = 0 ] ||
    fail "the database is not empty. Nothing was changed (deploy/README.md, part 7)."
  fetch_dump "$id" "$folder"
  fetch_deletions "$folder"
  # The database last and all at once: until then this can simply be run again.
  fetch_files "$id" "$FILES"
  load_dump "$folder"
  load_deletions "$folder"
  check_restored "$FILES"
  say "The restore is complete."
}

mkdir -p "$WORK"
case "${1:-}" in
  schedule | run | healthy | list) "$1" ;;
  drill | restore) "$1" "${2:-latest}" ;;
  *) fail "use schedule, run, list, drill or restore." ;;
esac
