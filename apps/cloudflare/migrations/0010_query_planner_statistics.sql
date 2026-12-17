-- Collect index statistics so SQLite chooses selective indexes.
-- Without sqlite_stat1, the planner picked (store_id, status) over narrower indexes and one board read on real data scanned
-- about 9,900 rows instead of 1,700, which would exhaust the Workers Free plan's 5 million daily D1 rows read.
-- ANALYZE writes one sqlite_stat1 row per index (about 140 rows). Backups and transfers skip sqlite_* tables.
ANALYZE;
