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

export_once() {
  rm -rf "$work"
  mkdir -p "$work/$name"
  fetch "$origin/_mn-backup/schema" > "$work/$name/schema.json"
  fetch "$origin/_mn-backup/tables" > "$work/$name/tables.tsv"
  changed=0
  tab=$(printf '\t')
  while IFS="$tab" read -r table rows columns; do
    [ -n "$table" ] || continue
    out="$work/$name/$table.ndjson"
    : > "$out"
    after=0
    while :; do
      fetch -D "$work/headers.txt" "$origin/_mn-backup/rows?table=$table&after=$after" >> "$out"
      count=$(header x-backup-rows)
      after=$(header x-backup-last-rowid)
      size=$(header x-backup-page-size)
      [ "$count" -lt "$size" ] && break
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
  export_once || { log "FAILED: data kept changing"; exit 1; }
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
