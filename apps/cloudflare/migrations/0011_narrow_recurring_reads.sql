-- Narrow the reads that ran all day on production and kept the account above the Workers Free plan's 5 million daily
-- D1 rows read. Each query below scanned a store's whole audit history (about 10,900 rows on the largest store), or every
-- delivery it ever sent, on each call. Measured on a copy of production with production statistics; see the
-- Cloudflare manual's "Daily read budget" section.

-- Full-time leave history for the dispatch ranking reads only removed or hidden board rows, not every audit row up to the date.
CREATE INDEX audit_logs_board_leave ON audit_logs (store_id, business_date)
WHERE action IN ('board.row_removed', 'board.row_hidden');

-- One business day's audit rows in creation order. Without it SQLite avoids the sort by walking (store_id, created_at)
-- through the store's whole history.
CREATE INDEX audit_logs_store_day_created ON audit_logs (store_id, business_date, created_at);

-- Cash settlement settings history for historical boards, already in the order the query asks for.
CREATE INDEX audit_logs_store_settings ON audit_logs (store_id, entity_id, created_at)
WHERE entity_type = 'store' AND action IN ('store.settings_updated', 'store.data_imported');

-- The undo check looks an audit row up directly instead of scanning the store's undos for each row.
CREATE INDEX audit_undos_store_audit_log ON audit_undos (store_id, audit_log_id);

-- The Mac agents poll for a dispatch SMS every 10 seconds. Like closing_deliveries_claim_order, this index holds only
-- queued or claimed rows in claim order, so an empty queue reads nothing instead of every message the store ever sent.
CREATE INDEX dispatch_deliveries_claim_order ON dispatch_sms_deliveries (store_id, target_date, id)
WHERE status IN ('QUEUED', 'CLAIMED');

-- The Mac agents ask for delivery receipts every minute. Only messages without a delivery confirmation are candidates,
-- so the index leaves out delivered ones instead of reading every message sent in the last 30 days.
DROP INDEX closing_deliveries_receipt_order;
CREATE INDEX closing_deliveries_receipt_order ON employee_closing_deliveries (store_id, delivery_checked_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0 AND delivery_status IS NOT 'DELIVERED';
CREATE INDEX settlement_deliveries_receipt_order ON employee_settlement_deliveries (store_id, delivery_checked_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0 AND delivery_status IS NOT 'DELIVERED';
CREATE INDEX dispatch_deliveries_receipt_order ON dispatch_sms_deliveries (store_id, delivery_checked_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0 AND delivery_status IS NOT 'DELIVERED';

-- Statistics for the new indexes (about 150 rows written).
ANALYZE;
