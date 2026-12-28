CREATE INDEX work_records_service_end_idx ON work_records (store_id, end_at)
WHERE deleted_at IS NULL AND status IN ('PENDING_PAYMENT', 'CONFIRMED') AND end_at IS NOT NULL;
