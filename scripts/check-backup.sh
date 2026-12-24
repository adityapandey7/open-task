#!/usr/bin/env bash
# Proves the backups of deploy/compose.yml (E11 S95): makes them, loses the whole
# database and every file, and gets them back.
#   bash scripts/check-backup.sh
# It has a Docker project of its own with invented data and a small S3 server as
# the backup storage. It touches no other database and leaves nothing behind.
set -euo pipefail
cd "$(dirname "$0")/.."

project=open-task-backup-check
temp=$(mktemp -d)
cat >"$temp/settings" <<'EOF'
DOMAIN=localhost
POSTGRES_PASSWORD=check
AUTH_SECRET=check
APPROVAL_LINK_SECRET=check
CRON_SECRET=check
BACKUP_REPOSITORY=s3:http://storage:8080/backups
BACKUP_KEY_ID=check
BACKUP_KEY=check-check
BACKUP_PASSWORD=check
EOF
cat >"$temp/storage.yml" <<'EOF'
services:
  storage:
    image: rclone/rclone:1.76.1
    # The bucket is there first, as at a real provider.
    entrypoint: ["sh", "-c"]
    command: ["mkdir -p /storage/backups && exec rclone serve s3 --addr :8080 --auth-key check,check-check /storage"]
    volumes:
      - storage:/storage
  backup:
    depends_on:
      storage:
        condition: service_started
volumes:
  storage:
EOF

dc() {
  docker compose -p "$project" --env-file "$temp/settings" \
    -f deploy/compose.yml -f "$temp/storage.yml" --progress quiet "$@"
}
once() { dc run --rm -T backup "$@"; }
in_backup() { dc exec -T backup sh -c "$1"; }
db() { dc exec -T postgres psql -X -v ON_ERROR_STOP=1 -qtA -U opentask -d opentask "$@"; }
ok() { echo "ok    $* (${SECONDS}s)"; }
wrong() { echo "FAIL  $*" >&2; exit 1; }
# Both must hold: the command fails, and it says why.
refuses() {
  local why=$1 said
  shift
  if said=$("$@" 2>&1); then wrong "should have failed: $*"; fi
  grep -q "$why" <<<"$said" || wrong "failed for another reason: $said"
}
clean_up() {
  local code=$?
  [ "$code" = 0 ] || dc logs --tail 40 backup || true
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$temp"
}
trap clean_up EXIT

dc down -v --remove-orphans
dc build backup
dc up -d --wait postgres storage

said=$(once run)
grep -q "no users yet" <<<"$said" || wrong "an empty database was backed up: $said"
ok "an empty database is not backed up"

# While the storage does not answer, restic keeps trying for minutes.
dc run -d --name "$project-stop" -e RESTIC_REPOSITORY=s3:http://storage:9999/backups backup >/dev/null
sleep 4
started=$SECONDS
docker stop --time 30 "$project-stop" >/dev/null
[ $((SECONDS - started)) -lt 10 ] && [ "$(docker inspect "$project-stop" --format '{{.State.ExitCode}}')" = 0 ] ||
  wrong "the service did not stop in time"
docker rm "$project-stop" >/dev/null
ok "the service stops at once, also in the middle of its work"

cat prisma/migrations/*/migration.sql | db >/dev/null
key=0123456789abcdef0123456789abcdef
db <<EOF
INSERT INTO users (id, email, name, updated_at) VALUES ('u1', 'asha@example.test', 'Asha ज़ोया', now());
INSERT INTO workspaces (id, name, updated_at) VALUES ('w1', 'Readable Studio', now());
INSERT INTO memberships (id, workspace_id, user_id, role, updated_at) VALUES ('m1', 'w1', 'u1', 'ADMIN', now());
INSERT INTO workspace_exports (id, workspace_id, requested_by_id, status, file_name, size, storage_key, table_count, record_count, file_count, finished_at, expires_at, updated_at)
  VALUES ('e1', 'w1', 'm1', 'READY', 'export.zip', 15, '$key', 1, 1, 0, now(), now() + interval '7 days', now());
EOF
dc run --rm -T --entrypoint sh backup -c "printf 'Readable file.\n' > /data/files/$key && chown 1000:1000 /data/files/$key"

# The service makes the first backup by itself: none was made today.
dc up -d backup
until=$((SECONDS + 45))
until in_backup 'backup healthy' || [ "$SECONDS" -ge "$until" ]; do sleep 1; done
in_backup 'backup healthy' || wrong "the service made no backup"
ok "the service makes the backup of the day, and is healthy"

if dc exec -T storage sh -c 'grep -rlE "Readable|asha@" /storage'; then
  wrong "the storage can read the backup"
fi
ok "the storage cannot read what is in it"

for days in 29 31; do
  in_backup "restic backup --quiet --host open-task --time \"\$(date -d '$days days ago' '+%F %T')\" /etc/hostname"
done
in_backup 'backup run' >/dev/null
kept=$(in_backup 'restic snapshots --json --no-lock' | grep -oE '"time":"[0-9-]{10}' | cut -d'"' -f4)
[ "$(wc -l <<<"$kept")" = 3 ] || wrong "expected 3 backups, found: $kept"
grep -q "$(in_backup "date -d '29 days ago' +%F")" <<<"$kept" || wrong "the one of 29 days ago is gone: $kept"
ok "a backup of 31 days ago is removed, one of 29 days ago stays"

said=$(in_backup 'backup drill')
grep -q "1 workspaces, 1 users, 0 tasks; 1 of 1 files" <<<"$said" || wrong "the drill: $said"
ok "the drill restores the data and the file"

refuses "not empty" in_backup 'backup restore'
ok "a restore over existing data is refused"

# The steps of deploy/README.md for going back to an earlier day.
dc stop backup
db -c "INSERT INTO workspace_deletions (id, workspace_id, planned_by_id, planned_at, due_at) VALUES ('d2', 'w1', 'm1', now(), now())"
once run >/dev/null
before=$(once list | grep -oE '^[0-9a-f]{8}' | tail -1)
db <<EOF
UPDATE workspaces SET name = 'A big mistake';
DELETE FROM workspace_deletions;
INSERT INTO workspace_deletions (id, workspace_id, planned_at, due_at, reminded_at, deleted_at) VALUES ('d9', 'w9', now(), now(), now(), now());
EOF
once run >/dev/null
dc exec -T postgres dropdb -U opentask --force opentask
dc exec -T postgres createdb -U opentask opentask
once restore "$before" >/dev/null
[ "$(db -c 'SELECT name FROM workspaces')" = "Readable Studio" ] || wrong "the earlier state is not back"
# A deletion since then is known, and one that was cancelled is not planned again.
[ "$(db -c 'SELECT workspace_id FROM workspace_deletions WHERE deleted_at IS NOT NULL')" = w9 ] &&
  [ "$(db -c 'SELECT count(*) FROM workspace_deletions')" = 1 ] ||
  wrong "the list of deleted workspaces is not the newest one"
# The newest backup must be the good one again for what follows.
once run >/dev/null
ok "going back to an earlier backup works"

# The server is lost. Only the storage is left.
dc rm -sfv backup postgres >/dev/null
docker volume rm "${project}_database" "${project}_files" >/dev/null
dc up -d --wait postgres
once restore >/dev/null
[ "$(db -c "SELECT u.name || ', ' || w.name FROM memberships m JOIN users u ON u.id = m.user_id JOIN workspaces w ON w.id = m.workspace_id")" = "Asha ज़ोया, Readable Studio" ] ||
  wrong "the data is not the same"
file=$(dc run --rm -T --entrypoint sh backup -c "stat -c %u /data/files /data/files/$key && cat /data/files/$key")
[ "$file" = $'1000\n1000\nReadable file.' ] || wrong "the file is not the same: $file"
ok "after losing the server, the data and the file are back, and belong to the app"

dc run --rm -T --entrypoint sh backup -c "rm /data/files/$key"
once run >/dev/null
refuses "Missing file" once drill
ok "the drill fails when a file is missing"

refuses "wrong password" dc run --rm -T -e RESTIC_PASSWORD=other backup run
refuses "not both set" dc run --rm -T -e RESTIC_REPOSITORY= backup run
ok "a wrong password and missing settings are reported"
