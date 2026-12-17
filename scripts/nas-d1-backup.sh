#!/bin/sh
# Nightly backup of the production D1 database onto the NAS (Synology Task Scheduler, root, daily 03:15).
#
#   MN_D1_BACKUP_DIR     backup directory (default /volume1/docker/massage-note-d1-backups)
#   MN_D1_BACKUP_ORIGIN  production origin (default https://massagenote.waltonjin.com)
#   MN_D1_BACKUP_KEEP    archives to keep (default 30)
#
# The directory holds the Worker's BACKUP_EXPORT_TOKEN in .export-token (mode 0600). Each run writes
# d1-<UTC>.tar.gz with schema.json, tables.tsv and one NDJSON file per table, plus a .sha256 file.
# Restore with `python3 scripts/cloudflare_transfer.py restore-nas-backup` (docs/operations/CLOUDFLARE.md#backups).
set -eu
umask 077
dir=${MN_D1_BACKUP_DIR:-/volume1/docker/massage-note-d1-backups}
origin=${MN_D1_BACKUP_ORIGIN:-https://massagenote.waltonjin.com}
keep=${MN_D1_BACKUP_KEEP:-30}
token=$(cat "$dir/.export-token")
stamp=$(date -u +%Y%m%dT%H%M%SZ)
work="$dir/.work-$stamp"
name="d1-$stamp"
trap 'rm -rf "$work"' EXIT
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*"; }
fetch() { curl -fsS --retry 3 --retry-delay 5 --max-time 120 -H "Authorization: Bearer $token" "$@"; }
header() { grep -i "^$1:" "$work/headers.txt" | tail -1 | tr -d '\r' | awk '{print $2}'; }

fail() { log "FAILED: $*"; exit 1; }
is_count() { case $1 in ''|*[!0-9]*) return 1 ;; esac; }

# Returns 0 when every table read back its listed row count and 1 when data changed during the export. Any download
# or format error exits the script: it is called from `if`, where `set -e` does not apply, so every step checks itself.
export_once() {
  rm -rf "$work"
  mkdir -p "$work/$name" || fail "cannot create $work"
  fetch "$origin/_mn-backup/schema" > "$work/$name/schema.json" || fail "schema download"
  grep -q '"name"' "$work/$name/schema.json" || fail "schema is empty"
  fetch "$origin/_mn-backup/tables" > "$work/$name/tables.tsv" || fail "table list download"
  tables=$(grep -c . "$work/$name/tables.tsv" || true)
  [ "$tables" -gt 0 ] || fail "table list is empty"
  changed=0
  tab=$(printf '\t')
  while IFS="$tab" read -r table rows columns; do
    [ -n "$table" ] || continue
    is_count "$rows" && [ -n "$columns" ] || fail "malformed table list line for $table"
    out="$work/$name/$table.ndjson"
    : > "$out"
    after=0
    while :; do
      fetch -D "$work/headers.txt" -o "$work/page" "$origin/_mn-backup/rows?table=$table&after=$after" || fail "$table rows after $after"
      count=$(header x-backup-rows)
      next=$(header x-backup-last-rowid)
      size=$(header x-backup-page-size)
      is_count "$count" && is_count "$next" && is_count "$size" && [ "$size" -gt 0 ] || fail "$table page after $after has no paging headers"
      cat "$work/page" >> "$out"
      [ "$count" -lt "$size" ] && break
      [ "$next" -gt "$after" ] || fail "$table paging did not advance past $after"
      after=$next
    done
    got=$(wc -l < "$out" | tr -d ' ')
    if [ "$got" -ne "$rows" ]; then
      log "$table changed during export ($rows listed, $got read)"
      changed=1
    fi
  done < "$work/$name/tables.tsv"
  return $changed
}

if ! export_once; then
  log "retrying once"
  sleep 60
  export_once || fail "data kept changing"
fi

archive="$dir/$name.tar.gz"
tar -czf "$archive.partial" -C "$work" "$name"
gzip -t "$archive.partial"
mv "$archive.partial" "$archive"
(cd "$dir" && sha256sum "$name.tar.gz" > "$name.tar.gz.sha256" && sha256sum -c "$name.tar.gz.sha256" > /dev/null)
log "saved $archive ($(wc -c < "$archive" | tr -d ' ') bytes, $(cut -f2 "$work/$name/tables.tsv" | awk '{s+=$1} END {print s}') rows)"

ls -1 "$dir" | grep -E '^d1-[0-9]{8}T[0-9]{6}Z\.tar\.gz$' | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
  rm -f "$dir/$old" "$dir/$old.sha256"
  log "removed $old"
done
