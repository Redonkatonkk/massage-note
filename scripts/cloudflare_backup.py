#!/usr/bin/env python3
"""Nightly encrypted backup of the production D1 database to the private recovery Drive folder.

The NAS recovery runner backs up PostgreSQL; after the Cloudflare cutover the business data lives in D1. This job
exports D1, verifies the export with the transfer tool (schema layout, per-table counts and SHA-256), encrypts it to
the recovery age recipient and publishes it beside the NAS snapshots under its own `d1-snapshot-` names, which the NAS
retention never touches. D1 Time Travel keeps a further seven days of point-in-time restores on the Free plan.

Restore: decrypt with the age identity from the Mac keychain, gunzip, then use the transfer tool's `import-d1` (a new
D1 database) or `restore-postgres` (back to NAS).
"""

import argparse
import datetime as dt
import gzip
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "scripts/recovery"))

import cloudflare_transfer as transfer  # noqa: E402
from recovery import Drive, RecoveryError, digest_file  # noqa: E402

NAME = re.compile(r"^d1-snapshot-\d{8}T\d{6}Z\.ndjson\.gz\.age$")


def run(args, **options):
    return subprocess.run(args, check=True, **options)


def export_d1(database, config, destination):
    # A Wrangler export reads every row once; the database is small enough to stay well inside the free read quota.
    run(["pnpm", "exec", "wrangler", "d1", "export", database, "--remote", "--config", str(config), "--output", str(destination)],
        cwd=ROOT, env={**__import__("os").environ, "WRANGLER_HIDE_BANNER": "true"}, stdout=subprocess.DEVNULL)


def publish(drive, sealed, keep):
    name = sealed.name
    if not NAME.fullmatch(name):
        raise RecoveryError("Invalid D1 backup name")
    checksum, size = digest_file(sealed), sealed.stat().st_size
    if drive.available() < size * 2:
        raise RecoveryError("Not enough Google Drive space for the D1 backup")
    drive.command(["copyto", str(sealed), drive.root + name])
    drive.verify(name, checksum, size)
    marker = sealed.with_name(name + ".sha256")
    marker.write_text(checksum + "\n")
    drive.command(["copyto", str(marker), drive.root + marker.name])
    # Prune only this job's committed snapshots (those with a verified checksum marker); never touch NAS recovery files.
    listing = {item["Name"] for item in drive.listing()}
    committed = sorted(name for name in listing if NAME.fullmatch(name) and name + ".sha256" in listing)
    for old in committed[:-keep]:
        drive.command(["deletefile", drive.root + old, "--drive-use-trash=false"])
        drive.command(["deletefile", drive.root + old + ".sha256", "--drive-use-trash=false"])
    return {"name": name, "sha256": checksum, "bytes": size, "retained": committed[-keep:]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True, help="recovery Drive config (rclone, folder binding)")
    parser.add_argument("--recipient", type=Path, required=True, help="age public recipient file")
    parser.add_argument("--age", default="age")
    parser.add_argument("--inventory", type=Path, required=True)
    parser.add_argument("--wrangler-config", type=Path, default=ROOT / "apps/cloudflare/wrangler.production.jsonc")
    parser.add_argument("--database", default="massage-note")
    parser.add_argument("--keep", type=int, default=14)
    parser.add_argument("--local-copy", type=Path, help="also keep the encrypted file in this directory")
    args = parser.parse_args()
    if not 1 <= args.keep <= 60:
        raise SystemExit("--keep must be between 1 and 60")
    recipient = args.recipient.read_text().strip()
    if not recipient.startswith("age1"):
        raise SystemExit("Expected an age public recipient")
    config = json.loads(args.config.read_text())
    drive = Drive(config)
    inventory = transfer.read_inventory(args.inventory)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    with tempfile.TemporaryDirectory(prefix="mn-d1-backup-") as directory:
        work = Path(directory)
        dump, snapshot = work / "d1.sql", work / "snapshot.ndjson"
        export_d1(args.database, args.wrangler_config, dump)
        with transfer.protected_output(snapshot) as output:
            transfer.sqlite_rows(None, dump, inventory, output)
        manifest = transfer.snapshots(snapshot, inventory, lambda _table, _row: None)
        compressed = work / "snapshot.ndjson.gz"
        with snapshot.open("rb") as source, gzip.open(compressed, "wb", compresslevel=9) as target:
            shutil.copyfileobj(source, target)
        sealed = work / f"d1-snapshot-{stamp}.ndjson.gz.age"
        run([args.age, "-r", recipient, "-o", str(sealed), str(compressed)])
        result = publish(drive, sealed, args.keep)
        if args.local_copy:
            args.local_copy.mkdir(parents=True, exist_ok=True, mode=0o700)
            shutil.copy2(sealed, args.local_copy / sealed.name)
        result["tables"] = len(manifest)
        result["rows"] = sum(table["rows"] for table in manifest.values())
        result["snapshotSha256"] = hashlib.sha256(snapshot.read_bytes()).hexdigest()
        print(json.dumps(result))


if __name__ == "__main__":
    main()
