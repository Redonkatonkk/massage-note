#!/usr/bin/env python3
"""Build and verify the reversible PostgreSQL/D1 business-data representation."""

import argparse
from contextlib import contextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sqlite3
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parent.parent
INVENTORY = ROOT / "apps/cloudflare/postgres-inventory.sql"
POSITION_OFFSET = 10**20
INTEGER_TYPES = {"integer", "bigint"}
POSTGRES_CAST = re.compile(r'::(?:"[A-Za-z0-9_]+"|character varying|bigint|integer|numeric|text)(?:\[\])?')
TIMESTAMP = "timestamp(3) with time zone"
SQLITE_NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))"
SQLITE_UUID = "(lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)),2) || '-' || substr('89ab',(random() & 3)+1,1) || substr(hex(randomblob(2)),2) || '-' || hex(randomblob(6))))"

RECONCILIATION_FIELDS = {
    "work_records": ("business_date", ("discounted_fee_performance_cents", "cash_service_cents", "card_service_cents",
                    "gift_card_service_cents", "total_tip_cents", "total_large_fee_wage_cents")),
    "gift_card_sales": ("business_date", ("cash_cents", "card_cents", "amount_cents", "face_value_cents", "discount_cents")),
    "daily_cash_settlements": ("business_date", ("cash_retained_cents", "cash_to_submit_to_store_cents",
                               "additional_service_wage_paid_cents", "non_cash_tip_paid_cents")),
    "payroll_settlements": ("settlement_date", ("service_wage_cents", "cash_tip_cents", "card_tip_cents",
                            "adjustment_cents", "total_paid_cents")),
    "business_day_closings": ("business_date", ()),
    "employee_closing_deliveries": ("business_date", ()),
    "employee_settlement_deliveries": ("period_end", ()),
    "dispatch_sms_deliveries": ("target_date", ()),
}


def ident(value):
    return '"' + value.replace('"', '""') + '"'


def literal(value):
    # SQL text literals cannot carry NUL. Escaping as UTF-8 also keeps file
    # import stable through the SQLite/D1 SQL tokenizer when text has newlines.
    if "\0" in value or "\n" in value or "\r" in value:
        return "CAST(X'" + value.encode().hex() + "' AS TEXT)"
    return "'" + value.replace("'", "''") + "'"


def ordinary_expression(expression):
    value = re.sub(r"'(-?\d+)'::(?:bigint|integer|numeric)\b", r"\1", expression)
    value = POSTGRES_CAST.sub("", value)
    value = re.sub(r"= ANY \((?P<wrapped>\()?ARRAY\[([^\]]+)\](?(wrapped)\))\)", r"IN (\2)", value)
    value = re.sub(r"\bbtrim\(", "trim(", value)
    value = re.sub(r"\bEXTRACT\(day FROM ([a-z_]+)\)", r"CAST(strftime('%d', \1) AS INTEGER)", value)
    return re.sub(r"\bnum_nonnulls\(([a-z_, ]+)\)", lambda match: "(" + " + ".join(f"({field.strip()} IS NOT NULL)" for field in match[1].split(",")) + ")", value)


def check_expression(item):
    name = item["name"]
    times = {
        "stores_business_cutoff_format": "business_cutoff_local",
        "lost_customers_occurred_time_format": "occurred_time",
        "dispatch_sms_settings_send_time_local_check": "send_time_local",
    }
    phones = {
        "dispatch_sms_settings_phone_e164_check": "phone_e164",
        "dispatch_sms_deliveries_recipient_phone_e164_check": "recipient_phone_e164",
    }
    if name in times:
        column = times[name]
        return f"CHECK ({column} GLOB '[0-2][0-9]:[0-5][0-9]' AND substr({column},1,2) <= '23')"
    if name in phones:
        column = phones[name]
        return f"CHECK (length({column}) BETWEEN 8 AND 16 AND {column} GLOB '+[1-9]*' AND substr({column},2) NOT GLOB '*[^0-9]*')"
    if name == "stores_code_six_digits":
        return "CHECK (length(store_code) = 6 AND store_code NOT GLOB '*[^0-9]*')"
    if name == "expense_default_amount_boundary_check":
        return """CHECK (default_amount_from >= start_date AND CASE WHEN unit = 'DAY'
  THEN CAST(julianday(default_amount_from) - julianday(start_date) AS INTEGER) % "interval" = 0
  ELSE strftime('%d', default_amount_from) = '01'
    AND ((CAST(strftime('%Y', default_amount_from) AS INTEGER) - CAST(strftime('%Y', start_date) AS INTEGER)) * 12
      + CAST(strftime('%m', default_amount_from) AS INTEGER) - CAST(strftime('%m', start_date) AS INTEGER)) % "interval" = 0 END)"""
    return ordinary_expression(item["definition"])


def column_ddl(column, primary):
    name = ident(column["column"])
    kind = column["type"]
    enum = column["enum"]
    default = column["default"]
    if column["sequence"] is not None:
        if kind != "bigint" or primary != [column["column"]]:
            raise ValueError(f"Unexpected sequence on {name}")
        return f"{name} INTEGER PRIMARY KEY AUTOINCREMENT"
    checks = []
    if kind == "boolean":
        checks.append(f"{name} IN (0,1)")
    elif enum:
        checks.append(f"{name} IN ({', '.join(map(literal, enum))})")
    elif kind == "jsonb":
        checks.append(f"{name} IS NULL OR json_valid({name})")
    elif kind == "numeric(20,10)":
        checks.append(f"length({name})=21 AND {name} NOT GLOB '*[^0-9]*' AND {name} BETWEEN '000000000000000000001' AND '199999999999999999999'")
    elif size := re.fullmatch(r"character(?: varying)?\((\d+)\)", kind):
        checks.append(f"length({name}) <= {size[1]}")
    elif kind not in {*INTEGER_TYPES, "uuid", "date", TIMESTAMP, "text"}:
        raise ValueError(f"Unsupported PostgreSQL type {kind}")

    sql = f'{name} {"INTEGER" if kind in INTEGER_TYPES or kind == "boolean" else "TEXT"}'
    if column["required"]:
        sql += " NOT NULL"
    if default is not None:
        value = {"now()": SQLITE_NOW, "CURRENT_TIMESTAMP": SQLITE_NOW, "gen_random_uuid()": SQLITE_UUID, "false": "0", "true": "1"}.get(default)
        if value is None:
            value = ordinary_expression(default)
            if not re.fullmatch(r"(?:-?\d+|'(?:[^']|'')*')", value):
                raise ValueError(f"Unsupported default for {name}: {default}")
        sql += " DEFAULT " + value
    return sql + "".join(f" CHECK ({check})" for check in checks)


def primary_key(table):
    keys = [constraint["columns"] for constraint in table["constraints"] if constraint["kind"] == "p"]
    if len(keys) != 1 or not keys[0]:
        raise ValueError(f"Expected one primary key for {table['table']}")
    return keys[0]


def schema_sql(inventory):
    if inventory["version"] != 2 or not inventory["tables"]:
        raise ValueError("Expected a version 2 PostgreSQL inventory with business tables")
    definitions = ["-- Generated with scripts/cloudflare_transfer.py schema. Review schema changes against PostgreSQL."]
    indexes = []
    for table in inventory["tables"]:
        key = primary_key(table)
        columns = [column_ddl(column, key) for column in table["columns"]]
        for constraint in table["constraints"]:
            kind = constraint["kind"]
            if kind == "c":
                expression = check_expression(constraint)
            elif kind == "f":
                if constraint["match"] != "s" or constraint["references"] is None:
                    raise ValueError(f"Unsupported foreign key {constraint['name']}")
                expression = constraint["definition"].removesuffix(" DEFERRABLE")
            elif kind in ("p", "u"):
                if kind == "p" and any(column["sequence"] for column in table["columns"]):
                    continue
                expression = constraint["definition"]
            else:
                raise ValueError(f"Unsupported constraint type {kind}")
            columns.append(f'CONSTRAINT {ident(constraint["name"])} {expression}')
        definitions.append(f'CREATE TABLE {ident(table["table"])} (\n  ' + ",\n  ".join(columns) + "\n) STRICT;")
        for index in table["indexes"]:
            sql = ordinary_expression(index["definition"].replace(" ON public.", " ON ").replace(" USING btree ", " "))
            if " USING " in sql:
                raise ValueError(f"Unsupported index method: {index['name']}")
            indexes.append(sql + ";")
    return "\n\n".join(definitions + indexes) + "\n"


def postgres_command(container, database):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", container) or not re.fullmatch(r"[A-Za-z0-9_]+", database):
        raise ValueError("Expected a local Docker container and a PostgreSQL database name")
    return ["docker", "exec", "-i", container, "sh", "-c",
            'exec psql -XqAt -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1"', "cloudflare-transfer", database]


def canonical_row(table, row, *, from_sqlite=False):
    if len(row) != len(table["columns"]):
        raise ValueError(f"Unexpected row width for {table['table']}")
    return [canonical_value(column["type"], value, from_sqlite=from_sqlite)
            for column, value in zip(table["columns"], row)]


def canonical_value(kind, value, *, from_sqlite=False):
    if value is None:
        return None
    if kind in INTEGER_TYPES:
        return str(int(value))
    if kind == "boolean":
        if value in ("true", "t", 1):
            return "true"
        if value in ("false", "f", 0):
            return "false"
        raise ValueError("Invalid boolean value")
    if kind == TIMESTAMP:
        normalized = value[:-1] + "+00:00" if value.endswith("Z") else re.sub(r"([+-]\d\d)$", r"\1:00", value)
        # PostgreSQL trims trailing zeros (".48" for 480 ms); Python before 3.11 accepts only 3 or 6 digits.
        normalized = re.sub(r"\.(\d{1,6})(?=[+-]\d\d:\d\d$)", lambda match: "." + match[1].ljust(6, "0"), normalized)
        instant = datetime.fromisoformat(normalized)
        if instant.tzinfo is None or instant.microsecond % 1000:
            raise ValueError("Expected timezone-aware milliseconds")
        return instant.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    if kind == "date":
        return date.fromisoformat(value).isoformat()
    if kind == "numeric(20,10)":
        decimal = (Decimal(value) - POSITION_OFFSET).scaleb(-10) if from_sqlite else Decimal(value)
        scaled = decimal.scaleb(10)
        if scaled != scaled.to_integral_exact() or abs(scaled) >= POSITION_OFFSET:
            raise ValueError("Position outside numeric(20,10)")
        return format(decimal, ".10f")
    if not isinstance(value, str):
        raise ValueError(f"Expected text for {kind}")
    if kind == "jsonb":
        return canonical_json(json.loads(value, parse_float=Decimal, parse_constant=reject_json_constant))
    return value


def reject_json_constant(value):
    raise ValueError(f"Invalid JSON number {value}")


def canonical_json(value):
    if isinstance(value, dict):
        return "{" + ",".join(f"{canonical_json(key)}:{canonical_json(value[key])}" for key in sorted(value)) + "}"
    if isinstance(value, list):
        return "[" + ",".join(map(canonical_json, value)) + "]"
    if isinstance(value, Decimal):
        return format(value if value else value.copy_abs(), "f")
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def d1_value(kind, value):
    if value is None:
        return "NULL"
    if kind in INTEGER_TYPES:
        number = int(value)
        if not -(2**63) <= number < 2**63:
            raise ValueError("Integer outside SQLite range")
        return str(number)
    if kind == "boolean":
        return "1" if canonical_value(kind, value) == "true" else "0"
    if kind == "numeric(20,10)":
        position = Decimal(canonical_value(kind, value)).scaleb(10)
        return literal(f"{POSITION_OFFSET + int(position):021d}")
    return literal(value)


def json_line(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"


@contextmanager
def protected_output(path):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", newline="\n", dir=path.parent, delete=False) as handle:
        temporary = Path(handle.name)
        try:
            yield handle
            handle.close()
            # Never replace a previous backup or a preexisting transfer artifact.
            os.link(temporary, path)
        finally:
            temporary.unlink()


def read_inventory(path):
    with path.open(encoding="utf-8") as handle:
        inventory = json.load(handle)
    if inventory["version"] != 2 or not inventory["tables"]:
        raise ValueError("Expected a version 2 inventory")
    return inventory


def data_layout(inventory):
    return [
        {"table": table["table"], "columns": [{"column": column["column"], "type": column["type"]} for column in table["columns"]],
         "primaryKey": primary_key(table)}
        for table in inventory["tables"]
    ]


def layout_hash(inventory):
    return hashlib.sha256(json_line(data_layout(inventory)).encode()).hexdigest()


def snapshot_header(inventory):
    return {"format": "massage-note-cloudflare-snapshot", "version": 1, "layout": layout_hash(inventory)}


def table_manifest(name, count, checksum):
    return {"table": name, "rows": count, "sha256": checksum.hexdigest()}


def write_snapshot(out, inventory, rows):
    out.write(json_line(snapshot_header(inventory)))
    for table in inventory["tables"]:
        name = table["table"]
        checksum = hashlib.sha256()
        count = 0
        for row in rows(table):
            line = json_line(row)
            checksum.update(line.encode())
            out.write(line)
            count += 1
        out.write(json_line(table_manifest(name, count, checksum)))


def read_header(handle, expected):
    if json.loads(handle.readline()) != expected:
        raise ValueError("Transfer format or schema layout does not match")


def check_end(handle):
    if handle.read(1):
        raise ValueError("Unexpected data after the final table")


def validate_snapshot_row(table, row):
    if not isinstance(row, list) or len(row) != len(table["columns"]) or any(value is not None and not isinstance(value, str) for value in row):
        raise ValueError(f"Invalid snapshot row for {table['table']}")


def read_snapshot_table(handle, table, manifest):
    checksum = hashlib.sha256()
    count = 0
    name = table["table"]
    for line in handle:
        row = json.loads(line)
        if isinstance(row, dict):
            if row != table_manifest(name, count, checksum):
                raise ValueError(f"Snapshot checksum mismatch for {name}")
            manifest[name] = row
            return
        validate_snapshot_row(table, row)
        checksum.update(line.encode())
        count += 1
        yield row
    raise ValueError(f"Incomplete snapshot for {name}")


def snapshots(path, inventory, row_callback):
    manifest = {}
    with path.open(encoding="utf-8") as handle:
        read_header(handle, snapshot_header(inventory))
        for table in inventory["tables"]:
            for row in read_snapshot_table(handle, table, manifest):
                row_callback(table, row)
        check_end(handle)
    return manifest


def row_key(table):
    names = [column["column"] for column in table["columns"]]
    positions = [names.index(name) for name in primary_key(table)]
    return lambda row: tuple(row[position] for position in positions)


def ordered_records(table, rows, get_key):
    previous = None
    for row in rows:
        key = get_key(row)
        if any(not isinstance(value, str) for value in key) or (previous is not None and key <= previous):
            raise ValueError(f"Invalid or non-increasing primary key for {table['table']}")
        previous = key
        yield key, row


def merge_records(before, after):
    left, right = next(before, None), next(after, None)
    while left is not None or right is not None:
        if right is None or (left is not None and left[0] < right[0]):
            yield left[0], left[1], None
            left = next(before, None)
        elif left is None or right[0] < left[0]:
            yield right[0], None, right[1]
            right = next(after, None)
        else:
            yield left[0], left[1], right[1]
            left, right = next(before, None), next(after, None)


def delta_header(inventory):
    return {**snapshot_header(inventory), "format": "massage-note-cloudflare-delta"}


def create_delta(out, inventory, baseline, latest):
    out.write(json_line(delta_header(inventory)))
    old_manifest, new_manifest = {}, {}
    with baseline.open(encoding="utf-8") as old, latest.open(encoding="utf-8") as new:
        read_header(old, snapshot_header(inventory))
        read_header(new, snapshot_header(inventory))
        for table in inventory["tables"]:
            get_key = row_key(table)
            previous = ordered_records(table, read_snapshot_table(old, table, old_manifest), get_key)
            current = ordered_records(table, read_snapshot_table(new, table, new_manifest), get_key)
            for key, before, after in merge_records(previous, current):
                if before != after:
                    out.write(json_line([key, after]))
            name = table["table"]
            out.write(json_line({"before": old_manifest[name], "after": new_manifest[name]}))
        check_end(old)
        check_end(new)


def read_delta_table(handle, table, manifests, get_key):
    width = len(primary_key(table))
    for line in handle:
        record = json.loads(line)
        if isinstance(record, dict):
            manifests[table["table"]] = record
            return
        if not isinstance(record, list) or len(record) != 2 or not isinstance(record[0], list) or len(record[0]) != width:
            raise ValueError(f"Invalid delta record for {table['table']}")
        key, row = record
        if row is not None:
            validate_snapshot_row(table, row)
            if tuple(key) != get_key(row):
                raise ValueError(f"Delta row does not match its key for {table['table']}")
        yield (tuple(key), row)
    raise ValueError(f"Incomplete delta for {table['table']}")


def apply_delta(out, inventory, baseline, delta):
    old_manifest, expected = {}, {}
    with baseline.open(encoding="utf-8") as old, delta.open(encoding="utf-8") as patch:
        read_header(old, snapshot_header(inventory))
        read_header(patch, delta_header(inventory))

        def rows(table):
            name = table["table"]
            get_key = row_key(table)
            previous = ordered_records(table, read_snapshot_table(old, table, old_manifest), get_key)
            changes = ordered_records(table, read_delta_table(patch, table, expected, get_key), lambda record: record[0])
            checksum = hashlib.sha256()
            count = 0
            for _, before, change in merge_records(previous, changes):
                if change is not None and before is None and change[1] is None:
                    raise ValueError(f"Delta deletes a missing primary key for {name}")
                row = before if change is None else change[1]
                if row is not None:
                    checksum.update(json_line(row).encode())
                    count += 1
                    yield row
            actual = {"before": old_manifest[name], "after": table_manifest(name, count, checksum)}
            if expected[name] != actual:
                raise ValueError(f"Delta base or output checksum mismatch for {name}")

        write_snapshot(out, inventory, rows)
        check_end(old)
        check_end(patch)


def reconciliation_snapshot(path, inventory):
    fields = {}
    groups = {}
    for table in inventory["tables"]:
        name = table["table"]
        if name not in RECONCILIATION_FIELDS:
            continue
        date_column, money = RECONCILIATION_FIELDS[name]
        columns = [column["column"] for column in table["columns"]]
        required = {"store_id", date_column, *money}
        optional = {"deleted_at", "status", "dispatch_started_at", "lease_token"}
        if not required.issubset(columns):
            raise ValueError(f"Missing reconciliation columns for {name}")
        fields[name] = (date_column, money, [(column, columns.index(column)) for column in sorted(required | (optional & set(columns)))])

    def observe(table, row):
        name = table["table"]
        if name not in fields:
            return
        date_column, money, positions = fields[name]
        values = {column: row[index] for column, index in positions}
        # Report soft-deleted rows and placeholders separately from the ledger.
        status = "DELETED" if values.get("deleted_at") is not None else values.get("status", "ACTIVE")
        key = (values["store_id"], values[date_column], name, status)
        bucket = groups.setdefault(key, {"rows": 0, "cents": {column: 0 for column in money}})
        bucket["rows"] += 1
        for column in money:
            if values[column] is not None:
                bucket["cents"][column] += int(values[column])
        if "dispatch_started_at" in values:
            bucket["dispatch_started"] = bucket.get("dispatch_started", 0) + int(values["dispatch_started_at"] is not None)
            bucket["with_lease_token"] = bucket.get("with_lease_token", 0) + int(values["lease_token"] is not None)

    manifest = snapshots(path, inventory, observe)
    return manifest, groups


def write_reconciliation(out, first, second, inventory):
    first_manifest, first_groups = reconciliation_snapshot(first, inventory)
    second_manifest, second_groups = reconciliation_snapshot(second, inventory)
    tables = [
        {"name": name, "source": first_manifest[name], "target": second_manifest[name], "matched": first_manifest[name] == second_manifest[name]}
        for name in first_manifest
    ]

    def serialize(values):
        if values is None:
            return None
        return {**values, "cents": {column: str(cents) for column, cents in values["cents"].items()}}

    groups = []
    for key in sorted(first_groups.keys() | second_groups.keys()):
        store, day, name, status = key
        source, target = first_groups.get(key), second_groups.get(key)
        groups.append({"storeId": store, "date": day, "ledger": name, "status": status,
                       "source": serialize(source), "target": serialize(target), "matched": source == target})
    out.write(json.dumps({"format": "massage-note-cloudflare-reconciliation", "version": 1,
                          "layout": layout_hash(inventory), "tables": tables, "daily": groups}, ensure_ascii=False, indent=2) + "\n")
    return first_manifest, second_manifest


def d1_tables():
    names = set()
    for migration in sorted((ROOT / "apps/cloudflare/migrations").glob("*.sql")):
        names.update(re.findall(r'CREATE TABLE "?([a-z_]+)"?', migration.read_text(encoding="utf-8")))
    return names


def without_tables(inventory, excluded):
    """Drops legacy PostgreSQL tables that no current schema defines, such as service_item_durations."""
    unknown = set(excluded) - {table["table"] for table in inventory["tables"]}
    if unknown:
        raise ValueError("Excluded tables are not in the inventory: " + ", ".join(sorted(unknown)))
    defined = set(excluded) & d1_tables()
    if defined:
        raise ValueError("Cannot exclude tables that the D1 schema defines: " + ", ".join(sorted(defined)))
    return {**inventory, "tables": [table for table in inventory["tables"] if table["table"] not in excluded]}


# Rows the Worker never reads again: expired replay receipts and old change notifications. Business data,
# audit history and undo records always transfer in full. {at} is the prune horizon: the snapshot transaction's
# start time, or a fixed earlier instant so a later snapshot keeps every transient row an earlier one kept and a
# delta between them never deletes from these append-only tables.
TRANSIENT_ROWS = {
    "idempotency_requests": "expires_at > {at}",
    "domain_outbox": "created_at > {at} - interval '7 days'",
}


def postgres_rows(command, inventory, out, excluded=(), prune=False, prune_at=None):
    if prune_at is not None and not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z", prune_at):
        raise ValueError("--prune-at must be a UTC timestamp such as 2026-12-16T20:00:00Z")
    horizon = f"TIMESTAMPTZ '{prune_at}'" if prune_at else "now()"
    # One psql connection and one MVCC snapshot for all tables. The sentinel is
    # a bare table name, which cannot be a json_build_array row.
    sql = ["BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;", "SET LOCAL TIME ZONE 'UTC';", "SET LOCAL DateStyle = 'ISO, YMD';",
           INVENTORY.read_text(encoding="utf-8"), "\\echo EOF:inventory"]
    for table in inventory["tables"]:
        name = table["table"]
        fields = [f'{ident(column["column"])}::text' for column in table["columns"]]
        order = [f'{ident(column)}::text COLLATE "C"' for column in primary_key(table)]
        # json_build_array has a limit of 100 arguments in PostgreSQL.
        where = f" WHERE {TRANSIENT_ROWS[name].format(at=horizon)}" if (prune or prune_at) and name in TRANSIENT_ROWS else ""
        sql.append(f"SELECT json_build_array({', '.join(fields)}) FROM public.{ident(name)}{where} ORDER BY {', '.join(order)};")
        sql.append(f"\\echo EOF:{name}")
    sql.append("COMMIT;")

    with tempfile.TemporaryFile() as error, tempfile.TemporaryFile() as commands:
        commands.write(("\n".join(sql) + "\n").encode())
        commands.seek(0)
        with subprocess.Popen(command, stdin=commands, stdout=subprocess.PIPE, stderr=error, text=True, encoding="utf-8") as process:
            def rows(table):
                for line in process.stdout:
                    if line.strip() == f"EOF:{table['table']}":
                        return
                    yield canonical_row(table, json.loads(line))
                raise ValueError(f"PostgreSQL snapshot failed at {table['table']}")

            try:
                current = without_tables(json.loads(process.stdout.readline()), excluded)
                if process.stdout.readline().strip() != "EOF:inventory" or data_layout(current) != data_layout(inventory):
                    raise ValueError("Source schema layout differs from the supplied inventory")
                write_snapshot(out, inventory, rows)
                if process.wait() != 0:
                    raise ValueError("PostgreSQL snapshot failed")
            finally:
                if process.poll() is None:
                    process.terminate()


@contextmanager
def sqlite_source(path, dump):
    if path is not None:
        with sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True) as database:
            yield database
        return
    with tempfile.TemporaryDirectory(prefix="massage-note-d1-") as directory:
        with sqlite3.connect(Path(directory) / "isolated.sqlite") as database:
            def authorize(action, subject, argument, _database, _source):
                if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
                    return sqlite3.SQLITE_DENY
                if action == sqlite3.SQLITE_PRAGMA and subject.lower() == "writable_schema":
                    return sqlite3.SQLITE_DENY
                if action == sqlite3.SQLITE_FUNCTION and argument.lower() == "load_extension":
                    return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK

            database.set_authorizer(authorize)
            database.executescript(dump.read_text(encoding="utf-8"))
            yield database


def sqlite_rows(path, dump, inventory, out):
    with sqlite_source(path, dump) as database:
        database.execute("BEGIN")
        if database.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("D1 snapshot has broken references")

        def rows(table):
            fields = ", ".join(ident(column["column"]) for column in table["columns"])
            order = ", ".join(f"CAST({ident(column)} AS TEXT) COLLATE BINARY" for column in primary_key(table))
            for row in database.execute(f'SELECT {fields} FROM {ident(table["table"])} ORDER BY {order}'):
                yield canonical_row(table, row, from_sqlite=True)

        write_snapshot(out, inventory, rows)


# The D1 Free plan meters about 100,000 written rows (including index entries) per UTC day. A large import can be
# split: "core" holds business tables, "history" the audit trail and transient tables. No core table references
# a history table, so each part is a consistent, independently verifiable import into a fenced database.
HISTORY_TABLES = {"audit_logs", "audit_log_transactions", "audit_row_changes", "audit_undos", "idempotency_requests", "domain_outbox"}


def d1_delta(out, inventory, baseline, latest):
    """Writes SQL that moves a fenced D1 database from the baseline snapshot to the latest one.

    Inserts run parents first and deletions children first. Updates set only the changed columns, so append-only
    triggers that guard unchanged identity columns never fire. Verify that D1 equals the baseline before applying
    the file, and compare D1 with the latest snapshot afterwards.
    """
    tables = inventory["tables"]
    order, deferred = insertion_order(tables)
    inserts = {name: [] for name in order}
    deletes = {name: [] for name in order}
    early = {name: [] for name in order}
    updates, late, guards = [], [], []
    staged = 0
    protected = delete_protected_tables()
    unique_sets = {table["table"]: unique_column_sets(table) for table in tables}

    def encode(table, column, value, buffer):
        nonlocal staged
        encoded = d1_value(column["type"], value)
        if len(encoded) > D1_VALUE_LIMIT and isinstance(value, str) and column["type"] not in INTEGER_TYPES:
            staged += 1
            for part_number, segment in enumerate(text_segments(value)):
                buffer.append(f"INSERT INTO transfer_text_segments VALUES ({staged}, {part_number}, {literal(segment)});\n")
            encoded = f"(SELECT group_concat(segment, '' ORDER BY part) FROM transfer_text_segments WHERE value_id = {staged})"
        return encoded

    def where(table, key):
        columns = {column["column"]: column for column in table["columns"]}
        return " AND ".join(f"{ident(name)} = {d1_value(columns[name]['type'], value)}" for name, value in zip(primary_key(table), key))

    manifests_old, manifests_new = {}, {}
    claimed = {}
    with baseline.open(encoding="utf-8") as old, latest.open(encoding="utf-8") as new:
        read_header(old, snapshot_header(inventory))
        read_header(new, snapshot_header(inventory))
        for table in tables:
            name = table["table"]
            get_key = row_key(table)
            previous = ordered_records(table, read_snapshot_table(old, table, manifests_old), get_key)
            current = ordered_records(table, read_snapshot_table(new, table, manifests_new), get_key)
            for key, before, after in merge_records(previous, current):
                if before == after:
                    continue
                # Each changed row must still be in its baseline state, so a second or misdirected run fails.
                condition = where(table, key)
                if before is not None and after is not None:
                    condition += "".join(f" AND {ident(column['column'])} IS {d1_value(column['type'], prior)}"
                                         for column, value, prior in zip(table["columns"], after, before)
                                         if value != prior and len(d1_value(column["type"], prior)) <= D1_VALUE_LIMIT)
                present = "EXISTS" if before is not None else "NOT EXISTS"
                guards.append(f"INSERT INTO transfer_delta_guard VALUES ({present} (SELECT 1 FROM {ident(name)} WHERE {condition}));\n")
                if after is None:
                    if name in protected:
                        raise ValueError(f"{name} is append-only in D1; take the latest snapshot with --prune-at so no row disappears")
                    deletes[name].append((unique_values(table, unique_sets[name], before), f"DELETE FROM {ident(name)} WHERE {where(table, key)};\n"))
                    continue
                new_slots = unique_values(table, unique_sets[name], after)
                old_slots = unique_values(table, unique_sets[name], before) if before is not None else set()
                claimed.setdefault(name, set()).update(new_slots - old_slots)
                if before is None:
                    values, assignments = [], []
                    for column, value in zip(table["columns"], after):
                        encoded = encode(table, column, value, inserts[name])
                        if column["column"] in deferred.get(name, set()) and value is not None:
                            assignments.append(f"{ident(column['column'])} = {encoded}")
                            encoded = "NULL"
                        values.append(encoded)
                    columns = ", ".join(ident(column["column"]) for column in table["columns"])
                    inserts[name].append(f"INSERT INTO {ident(name)} ({columns}) VALUES ({', '.join(values)});\n")
                    if assignments:
                        late.append(f"UPDATE {ident(name)} SET {', '.join(assignments)} WHERE {where(table, key)};\n")
                else:
                    buffer = []
                    changed = [column["column"] for column, value, prior in zip(table["columns"], after, before) if value != prior]
                    assignments = [f"{ident(column['column'])} = {encode(table, column, value, buffer)}"
                                   for column, value, prior in zip(table["columns"], after, before) if value != prior]
                    buffer.append(f"UPDATE {ident(name)} SET {', '.join(assignments)} WHERE {where(table, key)};\n")
                    # An update that leaves a unique slot (closing an open shift, demoting an owner) must run before the
                    # statements that take that slot; one that changes a foreign key waits for new parent rows.
                    updates.append((name, old_slots - new_slots, bool(set(changed) & foreign_key_columns(table)), buffer))
        check_end(old)
        check_end(new)

    out.write("PRAGMA defer_foreign_keys = ON;\n")
    out.write("CREATE TABLE transfer_delta_guard (ok INTEGER NOT NULL CHECK(ok = 1));\n")
    out.write("INSERT INTO transfer_delta_guard VALUES (EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 0));\n")
    # Row counts must still match the baseline, which catches applying a delta twice or to the wrong database.
    for name in order:
        out.write(f"INSERT INTO transfer_delta_guard VALUES ((SELECT count(*) FROM {ident(name)}) = {manifests_old[name]['rows']});\n")
    out.writelines(guards)
    out.write("DROP TABLE transfer_delta_guard;\n")
    out.write("CREATE TABLE transfer_text_segments (value_id INTEGER NOT NULL, part INTEGER NOT NULL, segment TEXT NOT NULL, "
              "PRIMARY KEY (value_id, part)) STRICT;\n")
    # A deleted row whose unique values a new or changed row takes again must go first; other deletions run last,
    # after re-pointing updates, so no cascade removes a surviving child.
    for name in order:
        for values, statement in deletes[name]:
            (early if values & claimed.get(name, set()) else {}).setdefault(name, []).append(statement)
    for name in reversed(order):
        out.writelines(early[name])
    releasing = [update for update in updates if update[1] & claimed.get(update[0], set())]
    for name, _released, repoints, statements in releasing:
        if not repoints:
            out.writelines(statements)
    for name in order:
        out.writelines(inserts[name])
    out.writelines(late)
    for name, _released, repoints, statements in releasing:
        if repoints:
            out.writelines(statements)
    for update in updates:
        if update not in releasing:
            out.writelines(update[3])
    for name in reversed(order):
        out.writelines(statement for values, statement in deletes[name] if statement not in early[name])
    out.write("DROP TABLE transfer_text_segments;\n")
    summary = {name: {"inserted": sum(line.startswith(f"INSERT INTO {ident(name)} ") for line in inserts[name]), "deleted": len(deletes[name]),
                      "deletedFirst": len(early[name])}
               for name in order}
    print(json.dumps({"updates": len(updates) + len(late), "releasingUpdates": len(releasing),
                      "tables": {name: counts for name, counts in summary.items() if counts["inserted"] or counts["deleted"]}}))


def delete_protected_tables():
    """Tables whose D1 triggers abort every DELETE (append-only history)."""
    names = set()
    for migration in sorted((ROOT / "apps/cloudflare/migrations").glob("*.sql")):
        text = migration.read_text(encoding="utf-8")
        for match in re.finditer(r"CREATE TRIGGER \w+ BEFORE DELETE ON \"?(\w+)\"?\s+BEGIN\s+SELECT RAISE\(ABORT", text):
            names.add(match[1])
    return names


PREDICATE_TERM = re.compile(r"^\(*(NOT )?\"?(\w+)\"?(?: (IS NOT NULL|IS NULL)| = '([^']*)'(?:::\"?\w+\"?)?)?\)*$")


def partial_predicate(condition):
    """Parses the PostgreSQL partial-index conditions used here: col = 'X', col IS [NOT] NULL, NOT bool, joined by AND."""
    if condition is None:
        return []
    terms = []
    for part in re.split(r"\) AND \(|\s+AND\s+", condition.strip()):
        match = PREDICATE_TERM.match(part.strip())
        if not match:
            raise ValueError(f"Unsupported partial index condition: {condition}")
        negated, column, null_test, literal_value = match.groups()
        if negated:
            test = "not"
        elif null_test:
            test = null_test
        elif literal_value is not None:
            test = ("=", literal_value)
        else:
            test = "true"
        terms.append((column, test))
    return terms


def unique_column_sets(table):
    """Unique constraints and unique indexes with their partial-index conditions."""
    sets = [(tuple(constraint["columns"]), []) for constraint in table["constraints"] if constraint["kind"] == "u"]
    for index in table["indexes"]:
        match = re.match(r"CREATE UNIQUE INDEX \S+ ON \S+ USING btree \(([^)]*)\)(?: WHERE (.*))?$", index["definition"])
        if match:
            sets.append((tuple(part.strip().strip('"') for part in match[1].split(",")), partial_predicate(match[2])))
    names = [column["column"] for column in table["columns"]]
    return [(columns, predicate) for columns, predicate in sets
            if all(column in names for column in columns) and all(term[0] in names for term in predicate)]


def predicate_holds(predicate, value_of):
    for column, test in predicate:
        value = value_of(column)
        if test == "IS NULL" and value is not None or test == "IS NOT NULL" and value is None:
            return False
        if test == "not" and value != "false" or test == "true" and value != "true":
            return False
        if isinstance(test, tuple) and value != test[1]:
            return False
    return True


def unique_values(table, sets, row):
    names = [column["column"] for column in table["columns"]]
    value_of = lambda column: row[names.index(column)]
    values = set()
    for columns, predicate in sets:
        current = tuple(value_of(column) for column in columns)
        if None not in current and predicate_holds(predicate, value_of):
            values.add((columns, current))
    return values


def foreign_key_columns(table):
    return {column for constraint in table["constraints"] if constraint["kind"] == "f" for column in constraint["columns"]}


def insertion_order(tables):
    """Orders tables parents first. A nullable foreign key inside a cycle is filled after every row exists.

    The remote D1 importer may commit a large file in several transactions, so deferred foreign keys alone
    cannot carry a reference to a row that appears later in the file.
    """
    by_name = {table["table"]: table for table in tables}
    required = {name: {column["column"] for column in table["columns"] if column["required"]} for name, table in by_name.items()}
    edges = []  # (child, parent, columns)
    for name, table in by_name.items():
        for constraint in table["constraints"]:
            if constraint["kind"] == "f":
                parent = constraint["references"].split(".")[-1].strip('"')
                if parent in by_name:
                    edges.append((name, parent, tuple(constraint["columns"])))

    def reaches(start, goal, graph):
        seen, stack = set(), [start]
        while stack:
            node = stack.pop()
            if node == goal:
                return True
            if node not in seen:
                seen.add(node)
                stack.extend(parent for child, parent, _ in graph if child == node)
        return False

    deferred = {}
    kept = []
    for child, parent, columns in edges:
        cyclic = child == parent or reaches(parent, child, edges)
        if cyclic and not set(columns) & required[child]:
            deferred.setdefault(child, set()).update(columns)
        else:
            kept.append((child, parent))
    order, remaining = [], {name: {parent for child, parent in kept if child == name and parent != name} for name in by_name}
    while remaining:
        ready = sorted(name for name, parents in remaining.items() if not parents)
        if not ready:
            raise ValueError("Foreign key cycle without a nullable column: " + ", ".join(sorted(remaining)))
        for name in ready:
            order.append(name)
            del remaining[name]
        for parents in remaining.values():
            parents.difference_update(ready)
    return order, deferred


def d1_import(out, inventory, snapshot, part="all", split_at=None):
    """`history-early` holds only audit logs created before `split_at`; `history` with `split_at` holds the rest.

    Splitting the audit trail lets one history import span two UTC days of the D1 Free write quota.
    """
    if (part == "history-early" and not split_at) or (split_at and part not in ("history", "history-early")):
        raise ValueError("--split-at is required for history-early and allowed only with history")
    if split_at is not None and not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", split_at):
        raise ValueError("--split-at must be a UTC timestamp with milliseconds, such as 2026-12-01T00:00:00.000Z")

    def selected(table):
        if part == "history-early":
            return table["table"] == "audit_logs"
        return part == "all" or (table["table"] in HISTORY_TABLES) == (part == "history")

    def selected_row(table, row):
        if not split_at or table["table"] != "audit_logs":
            return True
        created = row[[column["column"] for column in table["columns"]].index("created_at")]
        return (created < split_at) == (part == "history-early")

    tables = [table for table in inventory["tables"] if selected(table)]
    order, deferred = insertion_order(tables)
    header = []
    header.append("PRAGMA defer_foreign_keys = ON;\n")
    # Refuse to overwrite a populated database, even if the source is empty.
    header.append("CREATE TABLE transfer_empty_guard (ok INTEGER NOT NULL CHECK(ok = 1));\n")
    header.append("INSERT INTO transfer_empty_guard VALUES (EXISTS (SELECT 1 FROM application_write_control WHERE id = 1 AND enabled = 0));\n")
    if part in ("history", "history-early"):
        header.append("INSERT INTO transfer_empty_guard VALUES (EXISTS (SELECT 1 FROM stores));\n")
    for table in tables:
        if part == "history" and split_at and table["table"] == "audit_logs":
            # The early part must already be in place, and nothing from this part yet.
            header.append(f"INSERT INTO transfer_empty_guard VALUES (NOT EXISTS (SELECT 1 FROM audit_logs WHERE created_at >= {literal(split_at)}));\n")
            header.append(None)  # replaced by the early row count once the snapshot is read
            continue
        header.append(f'INSERT INTO transfer_empty_guard VALUES (NOT EXISTS (SELECT 1 FROM {ident(table["table"])}));\n')
    header.append("DROP TABLE transfer_empty_guard;\n")
    # D1 rejects statements above 100 KB, while a row may hold 2 MB. Oversized text is staged in segments and
    # assembled inside the row's single INSERT, so append-only triggers never see an UPDATE.
    header.append("CREATE TABLE transfer_text_segments (value_id INTEGER NOT NULL, part INTEGER NOT NULL, segment TEXT NOT NULL, "
                  "PRIMARY KEY (value_id, part)) STRICT;\n")
    staged = 0
    statements = {name: [] for name in order}
    updates = []
    early_rows = 0

    def row_callback(table, row):
        nonlocal staged, early_rows
        if split_at and table["table"] == "audit_logs" and row[[column["column"] for column in table["columns"]].index("created_at")] < split_at:
            early_rows += 1
        if not selected(table) or not selected_row(table, row):
            return
        name = table["table"]
        buffer = statements[name]
        later = deferred.get(name, set())
        columns = ", ".join(ident(column["column"]) for column in table["columns"])
        values, assignments = [], []
        for column, value in zip(table["columns"], row):
            encoded = d1_value(column["type"], value)
            if len(encoded) > D1_VALUE_LIMIT and isinstance(value, str) and column["type"] not in INTEGER_TYPES:
                staged += 1
                for part_number, segment in enumerate(text_segments(value)):
                    buffer.append(f"INSERT INTO transfer_text_segments VALUES ({staged}, {part_number}, {literal(segment)});\n")
                encoded = (f"(SELECT group_concat(segment, '' ORDER BY part) FROM transfer_text_segments WHERE value_id = {staged})")
            if column["column"] in later and value is not None:
                assignments.append(f"{ident(column['column'])} = {encoded}")
                encoded = "NULL"
            values.append(encoded)
        buffer.append(f'INSERT INTO {ident(name)} ({columns}) VALUES ({", ".join(values)});\n')
        if assignments:
            key = " AND ".join(f"{ident(column)} = {d1_value(next(c['type'] for c in table['columns'] if c['column'] == column), row[[c['column'] for c in table['columns']].index(column)])}"
                               for column in primary_key(table))
            updates.append(f'UPDATE {ident(name)} SET {", ".join(assignments)} WHERE {key};\n')

    snapshots(snapshot, inventory, row_callback)
    early_guard = f"INSERT INTO transfer_empty_guard VALUES ((SELECT count(*) FROM audit_logs) = {early_rows});\n"
    out.writelines(early_guard if line is None else line for line in header)
    for name in order:
        out.writelines(statements[name])
    out.writelines(updates)
    out.write("DROP TABLE transfer_text_segments;\n")


D1_VALUE_LIMIT = 60_000


def text_segments(value):
    """Splits text so each SQL literal, including hexadecimal escaping, stays well below the D1 statement limit."""
    segment, size = [], 0
    for character in value:
        width = len(character.encode()) * 2 + 1
        if size + width > D1_VALUE_LIMIT // 2 and segment:
            yield "".join(segment)
            segment, size = [], 0
        segment.append(character)
        size += width
    if segment:
        yield "".join(segment)


def pg_value(value):
    if value is None:
        return r"\N"
    return value.replace("\\", "\\\\").replace("\t", r"\t").replace("\n", r"\n").replace("\r", r"\r")


def postgres_import(out, inventory, snapshot):
    out.write("\\set ON_ERROR_STOP 1\nBEGIN;\nSET LOCAL TIME ZONE 'UTC';\nSET LOCAL DateStyle = 'ISO, YMD';\n")
    tables = ", ".join(f'public.{ident(table["table"])}' for table in inventory["tables"])
    out.write(f"LOCK TABLE {tables} IN ACCESS EXCLUSIVE MODE;\n")
    out.write("CREATE TEMP TABLE transfer_empty_guard (ok BOOLEAN NOT NULL CHECK (ok)) ON COMMIT DROP;\n")
    for table in inventory["tables"]:
        out.write(f'INSERT INTO transfer_empty_guard VALUES (NOT EXISTS (SELECT 1 FROM public.{ident(table["table"])}));\n')
    # Production triggers must not regenerate audit/outbox rows during restore.
    # Foreign keys are verified explicitly in the same transaction below.
    out.write("SET LOCAL session_replication_role = replica;\n")
    active = None

    def row_callback(table, row):
        nonlocal active
        if table is not active:
            if active is not None:
                out.write("\\.\n")
            columns = ", ".join(ident(column["column"]) for column in table["columns"])
            out.write(f'COPY public.{ident(table["table"])} ({columns}) FROM STDIN;\n')
            active = table
        out.write("\t".join(map(pg_value, row)) + "\n")

    snapshots(snapshot, inventory, row_callback)
    if active is not None:
        out.write("\\.\n")
    out.write("SET LOCAL session_replication_role = origin;\n")
    for table in inventory["tables"]:
        name = ident(table["table"])
        for constraint in table["constraints"]:
            if constraint["kind"] != "f":
                continue
            if constraint["match"] != "s" or len(constraint["referenceColumns"]) != len(constraint["columns"]):
                raise ValueError(f"Unsupported foreign key {constraint['name']}")
            columns = [f"child.{ident(column)}" for column in constraint["columns"]]
            populated = " AND ".join(f"{column} IS NOT NULL" for column in columns)
            link = " AND ".join(f"parent.{ident(ref)} = {column}" for ref, column in zip(constraint["referenceColumns"], columns))
            parent = ident(constraint["references"])
            out.write(f"INSERT INTO transfer_empty_guard VALUES (NOT EXISTS (SELECT 1 FROM public.{name} child WHERE {populated} AND NOT EXISTS (SELECT 1 FROM public.{parent} parent WHERE {link})));\n")
        for column in table["columns"]:
            if column["sequence"]:
                field = ident(column["column"])
                out.write(f"SELECT setval({literal(column['sequence'])}, COALESCE(MAX({field}), 1), MAX({field}) IS NOT NULL) FROM public.{name};\n")
    out.write("COMMIT;\n")


def restore_nas_backup(archive, output):
    """Rebuilds a SQLite database from a nightly NAS backup of D1 (scripts/nas-d1-backup.sh).

    The archive holds schema.json, tables.tsv ("table, rows, columns") and one NDJSON file per table whose lines are
    [rowid, [[values], ...]]. The result feeds `snapshot-d1 --sqlite`, then `import-d1` or `restore-postgres`.
    """
    import tarfile
    with tarfile.open(archive, "r:gz") as tar:
        members = {}
        for member in tar.getmembers():
            name = PurePosixPath(member.name).name
            if not member.isfile() or ".." in PurePosixPath(member.name).parts:
                continue
            members[name] = tar.extractfile(member).read()
    if "schema.json" not in members or "tables.tsv" not in members:
        raise ValueError("Not a NAS D1 backup: schema.json or tables.tsv is missing")
    schema = json.loads(members["schema.json"])
    tables = {}
    for line in members["tables.tsv"].decode().splitlines():
        name, rows, columns = line.split("\t")
        tables[name] = (int(rows), columns.split(",") if columns else [])
    if output.exists():
        raise ValueError("The output database already exists")
    database = sqlite3.connect(output)
    try:
        for entry in schema:
            if entry["type"] == "table" and entry["name"] in tables:
                database.execute(entry["sql"])
        for name, (expected, columns) in tables.items():
            placeholders = ", ".join("?" for _ in columns)
            statement = f"INSERT INTO {ident(name)} ({', '.join(ident(column) for column in columns)}) VALUES ({placeholders})"
            count = 0
            for line in members.get(f"{name}.ndjson", b"").decode().splitlines():
                if not line:
                    continue
                _rowid, groups = json.loads(line)
                values = [value for group in groups for value in group]
                if len(values) != len(columns):
                    raise ValueError(f"Column count mismatch in {name}")
                database.execute(statement, values)
                count += 1
            if count != expected:
                raise ValueError(f"{name}: backup lists {expected} rows but contains {count}")
        for entry in schema:
            if entry["type"] == "index" and entry["tableName"] in tables:
                database.execute(entry["sql"])
        database.commit()
    except Exception:
        database.close()
        output.unlink(missing_ok=True)
        raise
    database.close()
    print(json.dumps({"tables": len(tables), "rows": sum(rows for rows, _ in tables.values())}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("schema", "snapshot-postgres", "snapshot-d1", "import-d1", "restore-postgres", "compare", "create-delta", "apply-delta",
                 "d1-delta", "restore-nas-backup"):
        sub = commands.add_parser(name)
        sub.add_argument("--inventory", type=Path, required=True)
        if name != "compare":
            sub.add_argument("--output", type=Path, required=True)
        if name == "snapshot-postgres":
            sub.add_argument("--container", required=True)
            sub.add_argument("--database", required=True)
            sub.add_argument("--prune-at", help="prune transient rows against this UTC instant instead of the snapshot time")
            sub.add_argument("--prune-transient", action="store_true",
                             help="omit expired idempotency receipts and outbox rows older than seven days")
            sub.add_argument("--exclude-table", action="append", default=[],
                             help="legacy source table absent from the D1 schema; repeatable")
        if name == "snapshot-d1":
            source = sub.add_mutually_exclusive_group(required=True)
            source.add_argument("--sqlite", type=Path)
            source.add_argument("--d1-dump", type=Path)
        if name in ("import-d1", "restore-postgres", "compare", "create-delta", "apply-delta", "d1-delta"):
            sub.add_argument("--snapshot", type=Path, required=True)
        if name in ("compare", "create-delta", "d1-delta"):
            sub.add_argument("--against", type=Path, required=True)
        if name == "compare":
            sub.add_argument("--report", type=Path)
        if name == "apply-delta":
            sub.add_argument("--delta", type=Path, required=True)
        if name == "restore-nas-backup":
            sub.add_argument("--backup", type=Path, required=True)
        if name == "import-d1":
            sub.add_argument("--part", choices=("all", "core", "history-early", "history"), default="all")
            sub.add_argument("--split-at", help="UTC timestamp: history-early takes audit logs created before it, history the rest")
    args = parser.parse_args()
    if args.command == "restore-nas-backup":
        restore_nas_backup(args.backup, args.output)
        return
    inventory = read_inventory(args.inventory)
    if args.command == "compare":
        if args.report:
            with protected_output(args.report) as output:
                first, second = write_reconciliation(output, args.snapshot, args.against, inventory)
        else:
            first = snapshots(args.snapshot, inventory, lambda _table, _row: None)
            second = snapshots(args.against, inventory, lambda _table, _row: None)
        mismatch = [name for name in first if first[name] != second[name]]
        if mismatch:
            raise ValueError("Snapshot mismatch: " + ", ".join(mismatch))
        print(f"Matched {len(first)} tables and {sum(table['rows'] for table in first.values())} rows")
        return
    with protected_output(args.output) as output:
        if args.command == "schema":
            sql = schema_sql(inventory)
            with sqlite3.connect(":memory:") as probe:
                probe.executescript(sql)
            output.write(sql)
        elif args.command == "snapshot-postgres":
            postgres_rows(postgres_command(args.container, args.database), without_tables(inventory, args.exclude_table),
                          output, args.exclude_table, args.prune_transient, args.prune_at)
        elif args.command == "snapshot-d1":
            sqlite_rows(args.sqlite, args.d1_dump, inventory, output)
        elif args.command == "import-d1":
            d1_import(output, inventory, args.snapshot, args.part, args.split_at)
        elif args.command == "restore-postgres":
            postgres_import(output, inventory, args.snapshot)
        elif args.command == "create-delta":
            create_delta(output, inventory, args.snapshot, args.against)
        elif args.command == "apply-delta":
            apply_delta(output, inventory, args.snapshot, args.delta)
        elif args.command == "d1-delta":
            d1_delta(output, inventory, args.snapshot, args.against)


if __name__ == "__main__":
    main()
