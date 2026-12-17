import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from scripts import cloudflare_transfer as transfer


def column(name, kind):
    return {"column": name, "type": kind, "enum": None, "default": None, "sequence": None, "required": True}


def table(name, columns):
    return {"table": name, "columns": columns, "indexes": [], "constraints": [
        {"name": f"{name}_pkey", "kind": "p", "columns": ["id"], "definition": "PRIMARY KEY (id)"}
    ]}


INVENTORY = {"version": 2, "tables": [table("ledger", [
    column("id", "uuid"), column("amount", "bigint"), column("position", "numeric(20,10)"),
    column("at", transfer.TIMESTAMP), column("payload", "jsonb"), column("note", "text"),
])]}
ROW = ["10000000-0000-4000-8000-000000000001", "9007199254740993", "-12.1234567890",
       "2026-12-15T23:00:00.001Z", '{"large":9007199254740993,"manyDecimals":0.12345678901234567890123456789}', "实际\tnote\\\nwith 'quotes'"]


class TransferTests(unittest.TestCase):
    def test_postgres_timestamps_with_trimmed_milliseconds(self):
        # PostgreSQL prints 480 ms as ".48"; real production rows use this form.
        for value, expected in [("2026-11-23 22:34:27.48+00", "2026-11-23T22:34:27.480Z"),
                                ("2026-11-23 22:34:27+00", "2026-11-23T22:34:27.000Z"),
                                ("2026-11-23 17:34:27.5-05", "2026-11-23T22:34:27.500Z")]:
            self.assertEqual(transfer.canonical_value(transfer.TIMESTAMP, value), expected)
        with self.assertRaises(ValueError):
            transfer.canonical_value(transfer.TIMESTAMP, "2026-11-23 22:34:27.4801+00")

    def test_reconciliation_separates_dates_stores_and_deleted_rows(self):
        sale = table("gift_card_sales", [
            column("id", "uuid"), column("store_id", "uuid"), column("business_date", "date"),
            column("cash_cents", "bigint"), column("card_cents", "bigint"), column("amount_cents", "bigint"),
            column("face_value_cents", "bigint"), column("discount_cents", "bigint"), column("deleted_at", transfer.TIMESTAMP),
        ])
        inventory = {**INVENTORY, "tables": [sale]}
        active_sale = ["01", "store-one", "2026-12-15", "9007199254740993", "0", "9007199254740993", "9007199254740994", "1", None]
        deleted_sale = ["02", *active_sale[1:-1], "2026-12-15T23:00:00.001Z"]
        other_sale = ["03", "store-two", "2026-12-16", *active_sale[3:]]
        with tempfile.TemporaryDirectory() as directory:
            first, second = (Path(directory) / name for name in ("source", "target"))
            with first.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda _table: [active_sale, deleted_sale, other_sale])
            with second.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda _table: [active_sale, deleted_sale])
            out = io.StringIO()
            transfer.write_reconciliation(out, first, second, inventory)
            report = json.loads(out.getvalue())
            self.assertFalse(report["tables"][0]["matched"])
            active, deleted, missing = report["daily"]
            self.assertEqual(active["source"]["cents"]["amount_cents"], "9007199254740993")
            self.assertTrue(active["matched"])
            self.assertEqual(deleted["status"], "DELETED")
            self.assertEqual(missing["storeId"], "store-two")
            self.assertIsNone(missing["target"])
            self.assertFalse(missing["matched"])

    def test_delta_stream_round_trips_updates_deletions_and_late_inserts(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            original = root / "original.ndjson"
            latest = root / "latest.ndjson"
            delta = root / "delta.ndjson"
            damaged = root / "broken.ndjson"
            recovered = root / "recovered.ndjson"
            removed = ["10000000-0000-4000-8000-000000000002", *ROW[1:]]
            updated = [ROW[0], "9007199254740997", *ROW[2:]]
            inserted = ["10000000-0000-4000-8000-000000000003", *ROW[1:]]
            with original.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, INVENTORY, lambda _table: [ROW, removed])
            with latest.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, INVENTORY, lambda _table: [updated, inserted])
            with transfer.protected_output(delta) as out:
                transfer.create_delta(out, INVENTORY, original, latest)
            self.assertIn(transfer.json_line([[removed[0]], None]), delta.read_text())
            for _ in range(2):
                out = io.StringIO()
                transfer.apply_delta(out, INVENTORY, original, delta)
                self.assertEqual(out.getvalue(), latest.read_text())
            damaged.write_text(delta.read_text().replace("9007199254740997", "9007199254740998", 1))
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                with transfer.protected_output(recovered) as out:
                    transfer.apply_delta(out, INVENTORY, original, damaged)
            self.assertFalse(recovered.exists())
            wrong = root / "wrong.ndjson"
            with wrong.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, INVENTORY, lambda _table: [updated, removed])
            with self.assertRaisesRegex(ValueError, "base or output checksum mismatch"):
                transfer.apply_delta(io.StringIO(), INVENTORY, wrong, delta)

    def test_d1_snapshot_and_copy_keep_money_precision_and_text(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot = root / "nas.ndjson"
            with snapshot.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, INVENTORY, lambda _table: [ROW])
            sql = io.StringIO()
            transfer.d1_import(sql, INVENTORY, snapshot)
            database_file = root / "test.sqlite"
            with sqlite3.connect(database_file) as database:
                database.executescript((transfer.ROOT / "apps/cloudflare/migrations/0001_command_transactions.sql").read_text())
                database.executescript(transfer.schema_sql(INVENTORY))
                database.executescript("BEGIN;\n" + sql.getvalue() + "COMMIT;\n")
                self.assertEqual(database.execute("SELECT amount FROM ledger").fetchone()[0], 9007199254740993)
                with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"):
                    database.executescript("BEGIN;\n" + sql.getvalue() + "COMMIT;\n")
                database.rollback()
            result = io.StringIO()
            transfer.sqlite_rows(database_file, None, INVENTORY, result)
            self.assertEqual(result.getvalue(), snapshot.read_text())
            pg = io.StringIO()
            transfer.postgres_import(pg, INVENTORY, snapshot)
            self.assertIn("9007199254740993\t-12.1234567890", pg.getvalue())
            self.assertIn("实际\\tnote\\\\\\nwith 'quotes'", pg.getvalue())

    def test_snapshot_checksum_fails_before_publishing_import_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot = root / "damaged.ndjson"
            out = io.StringIO()
            transfer.write_snapshot(out, INVENTORY, lambda _table: [ROW])
            snapshot.write_text(out.getvalue().replace("9007199254740993", "9007199254740994", 1))
            output = root / "import.sql"
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                with transfer.protected_output(output) as stream:
                    transfer.d1_import(stream, INVENTORY, snapshot)
            self.assertFalse(output.exists())

    def test_cyclic_tables_import_parents_first_with_immediate_foreign_keys(self):
        def fk(name, columns, parent):
            return {"name": name, "kind": "f", "match": "s", "columns": columns, "references": f"public.{parent}",
                    "definition": f"FOREIGN KEY ({', '.join(columns)}) REFERENCES {parent}(id)"}

        stores = table("stores", [column("id", "uuid"), {**column("owner_id", "uuid"), "required": False}])
        members = table("members", [column("id", "uuid"), column("store_id", "uuid"), column("note", "text")])
        audit = table("audit_logs", [column("id", "uuid"), column("store_id", "uuid")])
        stores["constraints"].append(fk("stores_owner", ["owner_id"], "members"))
        members["constraints"].append(fk("members_store", ["store_id"], "stores"))
        audit["constraints"].append(fk("audit_store", ["store_id"], "stores"))
        inventory = {"version": 2, "tables": [audit, members, stores]}
        order, deferred = transfer.insertion_order(inventory["tables"])
        self.assertLess(order.index("stores"), order.index("members"))
        self.assertEqual(deferred, {"stores": {"owner_id"}})
        store, member = "10000000-0000-4000-8000-00000000000a", "10000000-0000-4000-8000-00000000000b"
        long_note = "长\n" * 40_000
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot = root / "nas.ndjson"
            rows = {"stores": [[store, member]], "members": [[member, store, long_note]],
                    "audit_logs": [["10000000-0000-4000-8000-00000000000c", store]]}
            with snapshot.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda item: rows[item["table"]])
            with sqlite3.connect(root / "d1.sqlite", isolation_level=None) as database:
                database.executescript((transfer.ROOT / "apps/cloudflare/migrations/0001_command_transactions.sql").read_text())
                database.executescript(transfer.schema_sql(inventory))
                database.execute("PRAGMA foreign_keys = ON")
                for part in ("history", "core", "history"):
                    sql = io.StringIO()
                    transfer.d1_import(sql, inventory, snapshot, part)
                    script = sql.getvalue().replace("PRAGMA defer_foreign_keys = ON;\n", "")
                    self.assertTrue(all(len(line) < 100_000 for line in script.splitlines()))
                    # Foreign keys stay immediate inside the transaction: no deferral can hide an ordering error.
                    if part == "history" and not database.execute("SELECT count(*) FROM stores").fetchone()[0]:
                        with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"):
                            database.executescript("BEGIN;\n" + script + "COMMIT;\n")
                        database.execute("ROLLBACK")
                        continue
                    database.executescript("BEGIN;\n" + script + "COMMIT;\n")
                self.assertEqual(database.execute("SELECT owner_id FROM stores").fetchone()[0], member)
                self.assertEqual(database.execute("SELECT note FROM members").fetchone()[0], long_note)
                self.assertEqual(database.execute("SELECT count(*) FROM audit_logs").fetchone()[0], 1)
                self.assertEqual(database.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_history_audit_split_imports_in_order_and_matches(self):
        audit = table("audit_logs", [column("id", "uuid"), column("created_at", transfer.TIMESTAMP)])
        stores = table("stores", [column("id", "uuid")])
        inventory = {"version": 2, "tables": [audit, stores]}
        rows = {"stores": [["10000000-0000-4000-8000-0000000000aa"]],
                "audit_logs": [[f"10000000-0000-4000-8000-00000000000{digit}", f"2026-10-0{digit}T00:00:00.000Z"] for digit in "1234"]}
        split = "2026-10-03T00:00:00.000Z"
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot = root / "nas.ndjson"
            with snapshot.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda item: rows[item["table"]])
            with self.assertRaisesRegex(ValueError, "split-at"):
                transfer.d1_import(io.StringIO(), inventory, snapshot, "history-early")
            parts = {}
            for part, at in (("core", None), ("history-early", split), ("history", split)):
                sql = io.StringIO()
                transfer.d1_import(sql, inventory, snapshot, part, at)
                parts[part] = sql.getvalue()
            database_file = root / "d1.sqlite"
            with sqlite3.connect(database_file, isolation_level=None) as database:
                database.executescript((transfer.ROOT / "apps/cloudflare/migrations/0001_command_transactions.sql").read_text())
                database.executescript(transfer.schema_sql(inventory))
                database.executescript(parts["core"])
                applied = []
                for part in ("history", "history-early", "history-early", "history", "history"):
                    try:
                        database.executescript("BEGIN;\n" + parts[part] + "COMMIT;\n")
                        applied.append(True)
                    except sqlite3.IntegrityError:
                        database.execute("ROLLBACK")
                        applied.append(False)
                # Only the early part first, then the rest; repeats and the wrong order are refused.
                self.assertEqual(applied, [False, True, False, True, False])
            result = io.StringIO()
            transfer.sqlite_rows(database_file, None, inventory, result)
            self.assertEqual(result.getvalue(), snapshot.read_text())

    def test_d1_delta_reuses_unique_values_and_refuses_append_only_deletes(self):
        options = table("options", [column("id", "uuid"), column("label", "text")])
        options["indexes"] = [{"name": "options_label_key", "definition": "CREATE UNIQUE INDEX options_label_key ON public.options USING btree (label)"}]
        inventory = {"version": 2, "tables": [options]}
        old_id, new_id = "10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, latest = root / "base.ndjson", root / "latest.ndjson"
            with base.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda _table: [[old_id, "60 min"]])
            # NAS replaces a price option: the old row is deleted and a new ID takes the same unique label.
            with latest.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda _table: [[new_id, "60 min"]])
            seed, delta = io.StringIO(), io.StringIO()
            transfer.d1_import(seed, inventory, base)
            transfer.d1_delta(delta, inventory, base, latest)
            database_file = root / "d1.sqlite"
            with sqlite3.connect(database_file, isolation_level=None) as database:
                database.executescript((transfer.ROOT / "apps/cloudflare/migrations/0001_command_transactions.sql").read_text())
                database.executescript(transfer.schema_sql(inventory))
                database.executescript(seed.getvalue())
                database.executescript("BEGIN;\n" + delta.getvalue() + "COMMIT;\n")
                self.assertEqual(database.execute("SELECT id FROM options").fetchall(), [(new_id,)])
            # An update must still find the baseline value of every changed column.
            changed = root / "changed.ndjson"
            with changed.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, inventory, lambda _table: [[new_id, "90 min"]])
            update = io.StringIO()
            transfer.d1_delta(update, inventory, latest, changed)
            self.assertIn("\"label\" IS '60 min'", update.getvalue())
            outbox = table("domain_outbox", [column("id", "uuid")])
            history = {"version": 2, "tables": [outbox]}
            before, after = root / "outbox-before.ndjson", root / "outbox-after.ndjson"
            with before.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, history, lambda _table: [[old_id]])
            with after.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, history, lambda _table: [])
            with self.assertRaisesRegex(ValueError, "append-only"):
                transfer.d1_delta(io.StringIO(), history, before, after)

    def test_d1_delta_orders_updates_that_free_partial_unique_slots(self):
        shifts = table("shifts", [column("id", "uuid"), column("member", "text"), {**column("clock_out_at", transfer.TIMESTAMP), "required": False}])
        shifts["indexes"] = [{"name": "one_open", "definition":
            "CREATE UNIQUE INDEX one_open ON public.shifts USING btree (member) WHERE (clock_out_at IS NULL)"}]
        members = table("members", [column("id", "uuid"), column("role", "text")])
        members["indexes"] = [{"name": "one_owner", "definition":
            "CREATE UNIQUE INDEX one_owner ON public.members USING btree (role) WHERE (role = 'OWNER'::\"MembershipRole\")"}]
        inventory = {"version": 2, "tables": [members, shifts]}
        old_shift, new_shift = "10000000-0000-4000-8000-000000000009", "10000000-0000-4000-8000-000000000001"
        # The new owner's ID sorts first, so a primary-key order would promote before demoting.
        new_owner, old_owner = "10000000-0000-4000-8000-0000000000a1", "10000000-0000-4000-8000-0000000000b2"
        base_rows = {"shifts": [[old_shift, "m", None]], "members": [[new_owner, "MANAGER"], [old_owner, "OWNER"]]}
        latest_rows = {"shifts": [[new_shift, "m", None], [old_shift, "m", "2026-12-16T20:00:00.000Z"]],
                       "members": [[new_owner, "OWNER"], [old_owner, "MANAGER"]]}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, latest = root / "base.ndjson", root / "latest.ndjson"
            for path, rows in ((base, base_rows), (latest, latest_rows)):
                with path.open("w", encoding="utf-8") as out:
                    transfer.write_snapshot(out, inventory, lambda item, rows=rows: sorted(rows[item["table"]]))
            seed, delta = io.StringIO(), io.StringIO()
            transfer.d1_import(seed, inventory, base)
            transfer.d1_delta(delta, inventory, base, latest)
            database_file = root / "d1.sqlite"
            with sqlite3.connect(database_file, isolation_level=None) as database:
                database.executescript((transfer.ROOT / "apps/cloudflare/migrations/0001_command_transactions.sql").read_text())
                database.executescript(transfer.schema_sql(inventory))
                database.executescript(seed.getvalue())
                database.executescript("BEGIN;\n" + delta.getvalue() + "COMMIT;\n")
            result = io.StringIO()
            transfer.sqlite_rows(database_file, None, inventory, result)
            self.assertEqual(result.getvalue(), latest.read_text())
        self.assertEqual(sorted(transfer.delete_protected_tables()), ["ai_query_logs", "audit_logs", "domain_outbox"])

    def test_restore_nas_backup_rebuilds_rows_and_checks_counts(self):
        import tarfile
        schema = [{"type": "table", "name": "ledger", "tableName": "ledger",
                   "sql": "CREATE TABLE ledger (id TEXT PRIMARY KEY, amount INTEGER, note TEXT) STRICT"},
                  {"type": "index", "name": "ledger_note", "tableName": "ledger", "sql": "CREATE INDEX ledger_note ON ledger (note)"}]
        rows = [[1, [["10000000-0000-4000-8000-000000000001", 9007199254740993], ["实际\nnote"]]],
                [2, [["10000000-0000-4000-8000-000000000002", 5], [None]]]]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def archive(name, listed):
                folder = root / name / "d1-20261217T081500Z"
                folder.mkdir(parents=True)
                (folder / "schema.json").write_text(json.dumps(schema))
                (folder / "tables.tsv").write_text(f"ledger\t{listed}\tid,amount,note\n")
                (folder / "ledger.ndjson").write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows))
                path = root / f"{name}.tar.gz"
                with tarfile.open(path, "w:gz") as tar:
                    tar.add(folder, arcname=folder.name)
                return path
            output = root / "restored.sqlite"
            transfer.restore_nas_backup(archive("good", 2), output)
            with sqlite3.connect(output) as database:
                self.assertEqual(database.execute("SELECT amount, note FROM ledger ORDER BY id").fetchall(),
                                 [(9007199254740993, "实际\nnote"), (5, None)])
            with self.assertRaisesRegex(ValueError, "lists 3 rows but contains 2"):
                transfer.restore_nas_backup(archive("short", 3), root / "short.sqlite")
            self.assertFalse((root / "short.sqlite").exists())

    def test_d1_delta_moves_a_fenced_copy_to_the_latest_snapshot_once(self):
        first, second, third = (f"10000000-0000-4000-8000-00000000000{digit}" for digit in "123")
        later = [first, "1", "-1.0000000000", ROW[3], '{"a":1}', "changed"]
        added = [third, "5", "0.0000000000", "2026-12-16T00:00:00.000Z", "{}", "x" * 120_000]
        removed = [second, *ROW[1:]]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            base, latest = root / "base.ndjson", root / "latest.ndjson"
            with base.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, INVENTORY, lambda _table: [[first, *ROW[1:]], removed])
            with latest.open("w", encoding="utf-8") as out:
                transfer.write_snapshot(out, INVENTORY, lambda _table: [later, added])
            seed, delta = io.StringIO(), io.StringIO()
            transfer.d1_import(seed, INVENTORY, base)
            transfer.d1_delta(delta, INVENTORY, base, latest)
            self.assertIn('UPDATE "ledger" SET "amount" = 1, "position"', delta.getvalue())
            self.assertNotIn('"at" =', delta.getvalue())
            database_file = root / "d1.sqlite"
            with sqlite3.connect(database_file, isolation_level=None) as database:
                database.executescript((transfer.ROOT / "apps/cloudflare/migrations/0001_command_transactions.sql").read_text())
                database.executescript(transfer.schema_sql(INVENTORY))
                database.executescript(seed.getvalue())
                database.executescript(delta.getvalue())
                with self.assertRaisesRegex(sqlite3.IntegrityError, "CHECK constraint failed"):
                    database.executescript(delta.getvalue())
            result = io.StringIO()
            transfer.sqlite_rows(database_file, None, INVENTORY, result)
            self.assertEqual(result.getvalue(), latest.read_text())

    def test_index_checks_and_source_representation_match(self):
        self.assertEqual(transfer.canonical_value(transfer.TIMESTAMP, "2026-12-15 23:00:00.001+00"), ROW[3])
        self.assertEqual(transfer.canonical_value("jsonb", '{"b": 1e-2, "a": 9007199254740993}'),
                         '{"a":9007199254740993,"b":0.01}')
        expression = "CHECK ((amount_type = ANY (ARRAY['ALL'::text, 'SERVICE'::text])))"
        self.assertEqual(transfer.ordinary_expression(expression), "CHECK ((amount_type IN ('ALL', 'SERVICE')))")
        self.assertEqual(json.loads(transfer.json_line(ROW)), ROW)


if __name__ == "__main__":
    unittest.main()
