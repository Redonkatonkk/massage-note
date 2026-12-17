-- Reads that ran on a schedule or on common actions but scanned a store's whole history, so their cost kept growing
-- with every day of business. Each index below holds only the rows the query can return.

-- Receipt candidates for the Mac agents (every minute, three tables). 0011 ordered these by last check, so messages that
-- never confirm delivery (most SMS) stayed in the index forever and sorted first: each poll walked every one of them
-- before the 30-day window applied. Keyed by send time, the poll range-scans only the last 30 days.
DROP INDEX closing_deliveries_receipt_order;
DROP INDEX settlement_deliveries_receipt_order;
DROP INDEX dispatch_deliveries_receipt_order;
CREATE INDEX closing_deliveries_receipt_window ON employee_closing_deliveries (store_id, created_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0 AND delivery_status IS NOT 'DELIVERED';
CREATE INDEX settlement_deliveries_receipt_window ON employee_settlement_deliveries (store_id, created_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0 AND delivery_status IS NOT 'DELIVERED';
CREATE INDEX dispatch_deliveries_receipt_window ON dispatch_sms_deliveries (store_id, created_at, id)
WHERE status IN ('SENT', 'FAILED') AND attempt_count > 0 AND delivery_status IS NOT 'DELIVERED';

-- The work bot's finish and adjust commands look up an employee's unpaid work. Without this the lookup walked the
-- employee's whole work history three times per message.
CREATE INDEX work_records_pending_by_employee ON work_records (store_id, employee_membership_id, start_at)
WHERE status = 'PENDING_PAYMENT' AND deleted_at IS NULL;

-- The gift card ledger reads only paid work that used a gift card, instead of every confirmed record of the store.
CREATE INDEX work_records_gift_card_usage ON work_records (store_id, business_date, start_at, id)
WHERE status = 'CONFIRMED' AND deleted_at IS NULL AND gift_card_serial_number IS NOT NULL;

-- "Confirm <code>" in a work-bot group finds the sender's recent previews, not every operation they ever sent.
CREATE INDEX work_bot_operations_previews ON work_bot_operations (platform, bot_id, group_id, sender_id, created_at)
WHERE outcome = 'CONFIRMATION_REQUIRED';

-- Statistics for the new indexes.
ANALYZE;
